import logging
from datetime import datetime, timedelta, timezone
from typing import Optional

import requests
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import Plant, PlantWatering, WeatherConfig, WeatherLog

logger = logging.getLogger(__name__)


def get_current_weather(latitude: float, longitude: float) -> dict:
    """
    Fetch current weather using Open-Meteo (free, no API key required).
    Falls back to OpenWeatherMap if API key is configured.
    """
    if settings.OPENWEATHERMAP_API_KEY:
        return _get_openweathermap(latitude, longitude)
    return _get_open_meteo_current(latitude, longitude)


def _get_openweathermap(latitude: float, longitude: float) -> dict:
    """Fetch current weather from OpenWeatherMap API."""
    url = "https://api.openweathermap.org/data/2.5/weather"
    params = {
        "lat": latitude,
        "lon": longitude,
        "appid": settings.OPENWEATHERMAP_API_KEY,
        "units": "metric",
    }
    try:
        response = requests.get(url, params=params, timeout=10)
        response.raise_for_status()
    except requests.RequestException as exc:
        # The API key is in the query string and requests repeats the full URL in its
        # errors, so re-raise without it (and without chaining the original).
        status = getattr(getattr(exc, "response", None), "status_code", None)
        raise RuntimeError(f"OpenWeatherMap request failed ({status or type(exc).__name__})") from None
    return response.json()


def _get_open_meteo_current(latitude: float, longitude: float) -> dict:
    """Fetch current weather from Open-Meteo (free, no key needed), shaped like
    OpenWeatherMap's answer: rain and snow in mm of water for the last hour."""
    url = "https://api.open-meteo.com/v1/forecast"
    params = {
        "latitude": latitude,
        "longitude": longitude,
        "current": "temperature_2m,relative_humidity_2m,rain,showers,snowfall,weather_code",
        "timezone": "auto",
    }
    response = requests.get(url, params=params, timeout=10)
    response.raise_for_status()
    data = response.json()
    current = data.get("current", {})

    # Map WMO weather codes to conditions
    wmo_code = current.get("weather_code", 0)
    condition = _wmo_to_condition(wmo_code)

    # Convert to a common format compatible with our frontend
    return {
        "weather": [{"main": condition, "description": _wmo_to_description(wmo_code)}],
        "main": {
            "temp": current.get("temperature_2m"),
            "humidity": current.get("relative_humidity_2m"),
        },
        "rain": {"1h": (current.get("rain") or 0.0) + (current.get("showers") or 0.0)},
        "snow": {"1h": snow_cm_to_water_mm(current.get("snowfall") or 0.0)},
    }


# Open-Meteo: "7 cm of snow = 10 mm of precipitation water equivalent".
SNOW_CM_PER_WATER_MM = 0.7


def snow_cm_to_water_mm(cm: float) -> float:
    return cm / SNOW_CM_PER_WATER_MM


def _get_recent_and_forecast(latitude: float, longitude: float, hours: int) -> dict:
    """
    From Open-Meteo (free, no key): what fell in the last N hours and the temperature
    range of the next 24. Precipitation counts rain, showers and melted snow alike.

    Returns {"water_mm", "snowfall_cm", "forecast_min_c", "forecast_max_c"}; the
    forecast values are None when the answer has no hours ahead.
    """
    now = datetime.now(timezone.utc)
    start = now - timedelta(hours=hours)
    ahead = now + timedelta(hours=24)

    url = "https://api.open-meteo.com/v1/forecast"
    params = {
        "latitude": latitude,
        "longitude": longitude,
        "hourly": "precipitation,snowfall,temperature_2m",
        "start_date": start.strftime("%Y-%m-%d"),
        "end_date": ahead.strftime("%Y-%m-%d"),
        "timezone": "UTC",
    }
    response = requests.get(url, params=params, timeout=10)
    response.raise_for_status()
    hourly = response.json().get("hourly", {})
    times = hourly.get("time", [])

    def at(name: str, i: int) -> Optional[float]:
        values = hourly.get(name) or []
        return values[i] if i < len(values) else None

    water = snow = 0.0
    temps = []
    cutoff = start.strftime("%Y-%m-%dT%H:00")
    now_str = now.strftime("%Y-%m-%dT%H:00")
    ahead_str = ahead.strftime("%Y-%m-%dT%H:00")
    for i, t in enumerate(times):
        if cutoff <= t <= now_str:  # past hours only, each value sums its preceding hour
            water += at("precipitation", i) or 0.0
            snow += at("snowfall", i) or 0.0
        elif now_str < t <= ahead_str and at("temperature_2m", i) is not None:
            temps.append(at("temperature_2m", i))

    return {
        "water_mm": round(water, 2),
        "snowfall_cm": round(snow, 2),
        "forecast_min_c": min(temps) if temps else None,
        "forecast_max_c": max(temps) if temps else None,
    }


def _wmo_to_condition(code: int) -> str:
    """Map WMO weather code to a simple condition string."""
    if code == 0:
        return "Clear"
    if code in (1, 2, 3):
        return "Clouds"
    if code in (45, 48):
        return "Fog"
    if code in (51, 53, 55, 56, 57):
        return "Drizzle"
    if code in (61, 63, 65, 66, 67, 80, 81, 82):
        return "Rain"
    if code in (71, 73, 75, 77, 85, 86):
        return "Snow"
    if code in (95, 96, 99):
        return "Thunderstorm"
    return "Unknown"


def _wmo_to_description(code: int) -> str:
    """Map WMO weather code to a human-readable description."""
    descriptions = {
        0: "clear sky",
        1: "mainly clear", 2: "partly cloudy", 3: "overcast",
        45: "fog", 48: "depositing rime fog",
        51: "light drizzle", 53: "moderate drizzle", 55: "dense drizzle",
        56: "light freezing drizzle", 57: "dense freezing drizzle",
        61: "slight rain", 63: "moderate rain", 65: "heavy rain",
        66: "light freezing rain", 67: "heavy freezing rain",
        71: "slight snow", 73: "moderate snow", 75: "heavy snow",
        77: "snow grains",
        80: "slight rain showers", 81: "moderate rain showers", 82: "violent rain showers",
        85: "slight snow showers", 86: "heavy snow showers",
        95: "thunderstorm", 96: "thunderstorm with slight hail", 99: "thunderstorm with heavy hail",
    }
    return descriptions.get(code, "unknown")


def parse_rainfall(weather_data: dict) -> float:
    """Rain (without snow) in mm from a current-weather answer (works for both APIs)."""
    rain = weather_data.get("rain") or {}
    return rain.get("1h", rain.get("3h", 0.0)) or 0.0


def parse_snowfall(weather_data: dict) -> float:
    """Snow in cm from a current-weather answer; both APIs give it in mm of water."""
    snow = weather_data.get("snow") or {}
    return round((snow.get("1h", snow.get("3h", 0.0)) or 0.0) * SNOW_CM_PER_WATER_MM, 2)


def check_and_auto_water(db: Session) -> int:
    """
    Check weather for all enabled configs and auto-water outdoor plants
    that reach rain. Uses recent precipitation history (not just current weather)
    to avoid missing rain between checks. Snow counts too: it melts into the soil.
    Logs the 24-hour temperature forecast and sends frost / heat warnings.
    Returns total number of plants watered.
    """
    configs = db.query(WeatherConfig).filter(WeatherConfig.enabled == True).all()
    if not configs:
        return 0

    check_interval = settings.WEATHER_CHECK_INTERVAL_HOURS
    total_watered = 0
    watered_plant_ids: set = set()
    logs: list[tuple[WeatherConfig, WeatherLog]] = []

    for config in configs:
        try:
            # Get current weather for display/logging
            weather_data = get_current_weather(config.latitude, config.longitude)
        except Exception as e:
            logger.error(f"Failed to fetch weather for config {config.id}: {e}")
            continue

        current_snow_cm = parse_snowfall(weather_data)
        current_water = parse_rainfall(weather_data) + snow_cm_to_water_mm(current_snow_cm)
        # Recent precipitation over the check interval, and the next 24 hours
        try:
            recent = _get_recent_and_forecast(config.latitude, config.longitude, hours=check_interval)
        except Exception as e:
            logger.warning(f"Failed to fetch precipitation history for config {config.id}: {e}")
            recent = {"water_mm": 0.0, "snowfall_cm": 0.0, "forecast_min_c": None, "forecast_max_c": None}

        weather_main = weather_data.get("weather", [{}])[0].get("main", "Unknown")
        temperature = weather_data.get("main", {}).get("temp")

        # Use the higher of current or recent precipitation
        if current_water > recent["water_mm"]:
            effective_water, effective_snow = current_water, current_snow_cm
        else:
            effective_water, effective_snow = recent["water_mm"], recent["snowfall_cm"]
        effective_water = round(effective_water, 2)
        snowfall_cm = round(effective_snow, 2) or None

        # Check if precipitation exceeds configured threshold
        is_wet = effective_water >= settings.WEATHER_RAINFALL_THRESHOLD_MM

        watered_count = 0
        if is_wet:
            plants = _zone_plants(db, config, Plant.reaches_rain == True)

            check_time = datetime.now()
            today_start = check_time.replace(hour=0, minute=0, second=0, microsecond=0)
            for plant in plants:
                already_watered = (
                    db.query(PlantWatering)
                    .filter(
                        PlantWatering.plant_id == plant.id,
                        PlantWatering.user_id.is_(None),
                        PlantWatering.watered_at >= today_start,
                    )
                    .first()
                )
                if not already_watered and plant.id not in watered_plant_ids:
                    watering = PlantWatering(
                        plant_id=plant.id,
                        watered_at=check_time,
                        user_id=None,
                        rainfall_mm=effective_water,
                        snowfall_cm=snowfall_cm,
                    )
                    db.add(watering)
                    watered_plant_ids.add(plant.id)
                    watered_count += 1

        log = WeatherLog(
            latitude=config.latitude,
            longitude=config.longitude,
            city_name=config.city_name,
            weather_condition=weather_main,
            rainfall_mm=effective_water,
            snowfall_cm=snowfall_cm,
            temperature=temperature,
            forecast_min_c=recent["forecast_min_c"],
            forecast_max_c=recent["forecast_max_c"],
            auto_watered_count=watered_count,
        )
        db.add(log)
        logs.append((config, log))
        total_watered += watered_count

    db.commit()
    logger.info(f"Weather check complete. {total_watered} plants auto-watered.")

    from app.services import notifications

    for config, log in logs:
        try:
            notifications.send_weather_warnings(db, config, log)
        except Exception as e:  # a warning must never break the check
            logger.warning(f"Weather warning for config {config.id} failed ({type(e).__name__}): {e}")
    return total_watered


def _zone_plants(db: Session, config: WeatherConfig, *extra_filters) -> list[Plant]:
    """Active outdoor plants of a weather zone. Plants explicitly assigned to the zone
    always match; unassigned ones (weather_config_id IS NULL) only match the default
    zone, so a rainy zone cannot water plants that belong to (or default to) a dry one."""
    query = db.query(Plant).filter(
        Plant.is_outdoor == True,
        (Plant.is_archived == False) | (Plant.is_archived.is_(None)),
        *extra_filters,
    )
    if config.is_default:
        query = query.filter((Plant.weather_config_id == config.id) | (Plant.weather_config_id.is_(None)))
    else:
        query = query.filter(Plant.weather_config_id == config.id)
    return query.order_by(Plant.name).all()

"""Snow, the 24-hour forecast and what the weather check makes of them."""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.models import PlantWatering, WeatherLog
from app.services import weather_service


def _hour(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:00")


def _hourly_answer(past: list[tuple[float, float]], ahead_temps: list[float], past_temp: float = 5.0):
    """Open-Meteo hourly data around now: `past` = (precipitation mm, snowfall cm) for the last
    hours (oldest first, the last one is the current hour), then the hours ahead."""
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    times, precip, snow, temps = [], [], [], []
    for i, (mm, cm) in enumerate(past):
        times.append(_hour(now - timedelta(hours=len(past) - 1 - i)))
        precip.append(mm)
        snow.append(cm)
        temps.append(past_temp)
    for i, t in enumerate(ahead_temps, start=1):
        times.append(_hour(now + timedelta(hours=i)))
        precip.append(9.9)  # forecast precipitation must not count as fallen
        snow.append(9.9)
        temps.append(t)
    response = MagicMock()
    response.json.return_value = {"hourly": {"time": times, "precipitation": precip, "snowfall": snow,
                                             "temperature_2m": temps}}
    return response


class TestRecentAndForecast:
    def test_sums_the_past_and_ranges_the_next_24_hours(self):
        # 3 hours ago is outside the 2-hour window; the window includes both ends, the current
        # hour too. Ahead: 30 hours, of which only the next 24 count (the 40 °C come later).
        answer = _hourly_answer(past=[(8.0, 8.0), (0.5, 0.0), (1.4, 1.0), (2.1, 1.4)],
                                ahead_temps=[3.0, -2.5, 1.0] + [4.0] * 21 + [40.0] * 6)
        with patch("app.services.weather_service.requests.get", return_value=answer) as get:
            result = weather_service._get_recent_and_forecast(47.0, 15.4, hours=2)
        assert result == {"water_mm": 4.0, "snowfall_cm": 2.4, "forecast_min_c": -2.5, "forecast_max_c": 4.0}
        assert get.call_args.kwargs["params"]["hourly"] == "precipitation,snowfall,temperature_2m"

    def test_no_hours_ahead_means_no_forecast(self):
        answer = _hourly_answer(past=[(0.0, 0.0)], ahead_temps=[])
        with patch("app.services.weather_service.requests.get", return_value=answer):
            result = weather_service._get_recent_and_forecast(47.0, 15.4, hours=1)
        assert (result["forecast_min_c"], result["forecast_max_c"]) == (None, None)


class TestCurrentWeather:
    def test_open_meteo_splits_rain_and_snow(self):
        answer = MagicMock()
        answer.json.return_value = {"current": {"temperature_2m": -1.0, "relative_humidity_2m": 90, "rain": 0.2,
                                                "showers": 0.1, "snowfall": 1.4, "weather_code": 73}}
        with patch("app.services.weather_service.requests.get", return_value=answer):
            data = weather_service._get_open_meteo_current(47.0, 15.4)
        assert data["weather"][0] == {"main": "Snow", "description": "moderate snow"}
        assert round(weather_service.parse_rainfall(data), 2) == 0.3
        assert weather_service.parse_snowfall(data) == 1.4  # cm, back from mm of water

    def test_openweathermap_snow_in_mm_of_water(self):
        data = {"rain": {"1h": 0.4}, "snow": {"3h": 2.0}}
        assert weather_service.parse_rainfall(data) == 0.4
        assert weather_service.parse_snowfall(data) == 1.4
        assert weather_service.parse_snowfall({}) == 0.0


class TestCheckAndAutoWater:
    def _db(self, plants):
        db = MagicMock()
        config = SimpleNamespace(id=1, latitude=47.0, longitude=15.4, city_name="Graz", is_default=True)
        added = []
        db.add.side_effect = added.append
        queries = {"configs": [config]}

        def query(model):
            q = MagicMock()
            q.filter.return_value = q
            q.order_by.return_value = q
            if model is weather_service.WeatherConfig:
                q.all.return_value = queries["configs"]
            elif model is weather_service.Plant:
                q.all.return_value = plants
            else:  # PlantWatering: not watered today yet
                q.first.return_value = None
            return q

        db.query.side_effect = query
        return db, added

    def test_snow_waters_and_is_logged_as_snow(self):
        plant = SimpleNamespace(id=5, name="Boxwood")
        db, added = self._db([plant])
        current = {"weather": [{"main": "Snow"}], "main": {"temp": -1.0}, "rain": {"1h": 0.0}, "snow": {"1h": 0.0}}
        recent = {"water_mm": 4.0, "snowfall_cm": 2.8, "forecast_min_c": -4.0, "forecast_max_c": 1.0}
        with patch.object(weather_service, "get_current_weather", return_value=current), \
             patch.object(weather_service, "_get_recent_and_forecast", return_value=recent), \
             patch("app.services.notifications.send_weather_warnings") as warn:
            assert weather_service.check_and_auto_water(db) == 1

        watering, = [a for a in added if isinstance(a, PlantWatering)]
        assert (watering.plant_id, watering.rainfall_mm, watering.snowfall_cm, watering.user_id) == (5, 4.0, 2.8, None)
        log, = [a for a in added if isinstance(a, WeatherLog)]
        assert (log.weather_condition, log.rainfall_mm, log.snowfall_cm) == ("Snow", 4.0, 2.8)
        assert (log.forecast_min_c, log.forecast_max_c, log.auto_watered_count) == (-4.0, 1.0, 1)
        warn.assert_called_once()

    def test_dry_weather_waters_nothing_but_still_logs_the_forecast(self):
        db, added = self._db([SimpleNamespace(id=5, name="Boxwood")])
        current = {"weather": [{"main": "Clear"}], "main": {"temp": 31.0}}
        recent = {"water_mm": 0.2, "snowfall_cm": 0.0, "forecast_min_c": 19.0, "forecast_max_c": 33.0}
        with patch.object(weather_service, "get_current_weather", return_value=current), \
             patch.object(weather_service, "_get_recent_and_forecast", return_value=recent), \
             patch("app.services.notifications.send_weather_warnings"):
            assert weather_service.check_and_auto_water(db) == 0
        log, = [a for a in added if isinstance(a, WeatherLog)]
        assert (log.rainfall_mm, log.snowfall_cm, log.forecast_max_c) == (0.2, None, 33.0)
        assert not [a for a in added if isinstance(a, PlantWatering)]

    def test_a_failing_warning_does_not_break_the_check(self):
        db, _ = self._db([])
        current = {"weather": [{"main": "Clear"}], "main": {"temp": 5.0}}
        recent = {"water_mm": 0.0, "snowfall_cm": 0.0, "forecast_min_c": -5.0, "forecast_max_c": 2.0}
        with patch.object(weather_service, "get_current_weather", return_value=current), \
             patch.object(weather_service, "_get_recent_and_forecast", return_value=recent), \
             patch("app.services.notifications.send_weather_warnings", side_effect=RuntimeError("boom")):
            assert weather_service.check_and_auto_water(db) == 0

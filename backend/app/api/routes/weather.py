import logging
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.security import AUDIENCE_MEMBER, require_read_access, require_write_access
from app.database import get_db
from app.models import Plant, PlantWatering, User, WeatherConfig, WeatherLog
from app.schemas import (
    AutoWateringPaginatedResponse,
    AutoWateringResponse,
    WeatherConfigCreate,
    WeatherConfigResponse,
    WeatherConfigUpdate,
    WeatherLogPaginatedResponse,
)
from app.services.weather_service import (
    check_and_auto_water,
    get_current_weather,
    parse_rainfall,
    parse_snowfall,
)
from app.utils.errors import public_error

logger = logging.getLogger(__name__)

router = APIRouter()


def require_member_read(audience: str = Depends(require_read_access)) -> None:
    """Weather zones hold exact coordinates (often someone's home), so unlike the plant
    collection they are not shown to share-link viewers or anonymous readers."""
    if audience != AUDIENCE_MEMBER:
        raise HTTPException(status_code=404, detail="Not found")


def _clear_other_defaults(db: Session, keep_id: Optional[int]) -> None:
    """Ensure at most one weather config has is_default=True."""
    query = db.query(WeatherConfig).filter(WeatherConfig.is_default == True)
    if keep_id is not None:
        query = query.filter(WeatherConfig.id != keep_id)
    for other in query.all():
        other.is_default = False


def _ensure_default_exists(db: Session) -> None:
    """If no config is marked default, promote the lowest-id config."""
    has_default = db.query(WeatherConfig).filter(WeatherConfig.is_default == True).first()
    if has_default:
        return
    fallback = db.query(WeatherConfig).order_by(WeatherConfig.id).first()
    if fallback:
        fallback.is_default = True


@router.get("/configs", response_model=List[WeatherConfigResponse])
def get_weather_configs(
    db: Session = Depends(get_db),
    _: None = Depends(require_member_read),
):
    """Get all weather configurations."""
    return db.query(WeatherConfig).order_by(WeatherConfig.id).all()


@router.get("/config", response_model=WeatherConfigResponse)
def get_weather_config(
    db: Session = Depends(get_db),
    _: None = Depends(require_member_read),
):
    """Get the default weather configuration."""
    config = (
        db.query(WeatherConfig)
        .filter(WeatherConfig.is_default == True)
        .first()
        or db.query(WeatherConfig).order_by(WeatherConfig.id).first()
    )
    if not config:
        raise HTTPException(status_code=404, detail="No weather configuration found.")
    return config


@router.post("/config", response_model=WeatherConfigResponse)
def create_weather_config(
    data: WeatherConfigCreate,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    """Create a new weather configuration."""
    # First config created automatically becomes the default so NULL plants stay covered.
    has_any = db.query(WeatherConfig).first() is not None
    is_default = bool(data.is_default) if data.is_default is not None else False
    if not has_any:
        is_default = True

    config = WeatherConfig(
        user_id=current_user.id if current_user else None,
        city_name=data.city_name,
        latitude=data.latitude,
        longitude=data.longitude,
        enabled=data.enabled if data.enabled is not None else True,
        is_default=is_default,
    )
    db.add(config)
    db.flush()
    if is_default:
        _clear_other_defaults(db, keep_id=config.id)
    db.commit()
    db.refresh(config)
    return config


@router.put("/config/{config_id}", response_model=WeatherConfigResponse)
def update_weather_config(
    config_id: int,
    data: WeatherConfigUpdate,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    """Update a weather configuration by ID."""
    config = db.query(WeatherConfig).filter(WeatherConfig.id == config_id).first()
    if not config:
        raise HTTPException(status_code=404, detail="Weather configuration not found.")

    if data.city_name is not None:
        config.city_name = data.city_name
    if data.latitude is not None:
        config.latitude = data.latitude
    if data.longitude is not None:
        config.longitude = data.longitude
    if data.enabled is not None:
        config.enabled = data.enabled
    if data.is_default is not None:
        if data.is_default:
            config.is_default = True
            _clear_other_defaults(db, keep_id=config.id)
        elif config.is_default:
            # Refuse to leave the system without a default — caller must promote
            # another config by setting is_default=True on it instead.
            raise HTTPException(
                status_code=400,
                detail="Cannot unset is_default. Mark another weather config as default instead.",
            )

    db.commit()
    db.refresh(config)
    return config


@router.delete("/config/{config_id}", status_code=204)
def delete_weather_config(
    config_id: int,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    """Delete a weather configuration by ID."""
    config = db.query(WeatherConfig).filter(WeatherConfig.id == config_id).first()
    if not config:
        raise HTTPException(status_code=404, detail="Weather configuration not found.")

    was_default = bool(config.is_default)
    db.delete(config)
    db.flush()
    if was_default:
        _ensure_default_exists(db)
    db.commit()


@router.get("/current")
def get_current_weather_endpoint(
    config_id: Optional[int] = None,
    db: Session = Depends(get_db),
    _: None = Depends(require_member_read),
):
    """Get current weather for a configured location."""

    if config_id:
        config = db.query(WeatherConfig).filter(WeatherConfig.id == config_id).first()
    else:
        config = db.query(WeatherConfig).first()

    if not config:
        raise HTTPException(status_code=404, detail="No weather configuration found.")

    try:
        data = get_current_weather(config.latitude, config.longitude)
        weather_main = data.get("weather", [{}])[0].get("main", "Unknown")
        weather_desc = data.get("weather", [{}])[0].get("description", "")
        temp = data.get("main", {}).get("temp")
        humidity = data.get("main", {}).get("humidity")
        rainfall = parse_rainfall(data)

        return {
            "condition": weather_main,
            "description": weather_desc,
            "temperature": temp,
            "humidity": humidity,
            "rainfall_mm": rainfall,
            "snowfall_cm": parse_snowfall(data),
            "city_name": config.city_name,
        }
    except Exception as e:
        logger.warning(f"Failed to fetch weather: {e}")
        raise HTTPException(status_code=502, detail=public_error("Failed to fetch weather", e))


@router.get("/logs", response_model=WeatherLogPaginatedResponse)
def get_weather_logs(
    limit: int = 10,
    offset: int = 0,
    db: Session = Depends(get_db),
    _: None = Depends(require_member_read),
):
    """Get recent weather check logs."""
    total = db.query(WeatherLog).count()
    logs = (
        db.query(WeatherLog)
        .order_by(WeatherLog.checked_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return WeatherLogPaginatedResponse(items=logs, total=total, limit=limit, offset=offset)


@router.get("/waterings", response_model=AutoWateringPaginatedResponse)
def get_auto_waterings(
    limit: int = 10,
    offset: int = 0,
    db: Session = Depends(get_db),
    _: None = Depends(require_member_read),
):
    """Get recent auto-waterings (weather-triggered, user_id is NULL)."""
    base_query = (
        db.query(PlantWatering, Plant.id, Plant.name, Plant.weather_config_id, WeatherConfig.city_name)
        .join(Plant, PlantWatering.plant_id == Plant.id)
        .outerjoin(WeatherConfig, Plant.weather_config_id == WeatherConfig.id)
        .filter(PlantWatering.user_id.is_(None))
    )
    total = (
        db.query(PlantWatering)
        .filter(PlantWatering.user_id.is_(None))
        .count()
    )
    rows = (
        base_query
        .order_by(PlantWatering.watered_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )

    # For plants with no weather_config_id, use the default config name
    default_city = None
    if any(wc_id is None for _, _, _, wc_id, _ in rows):
        default_config = (
            db.query(WeatherConfig)
            .filter(WeatherConfig.is_default == True)
            .first()
        )
        if default_config:
            default_city = default_config.city_name

    items = [
        AutoWateringResponse(
            id=w.id,
            plant_id=plant_id,
            plant_name=plant_name,
            watered_at=w.watered_at,
            city_name=city_name or default_city,
            rainfall_mm=w.rainfall_mm,
            snowfall_cm=w.snowfall_cm,
        )
        for w, plant_id, plant_name, _wc_id, city_name in rows
    ]
    return AutoWateringPaginatedResponse(items=items, total=total, limit=limit, offset=offset)


@router.post("/check")
def trigger_weather_check(
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(require_write_access),
):
    """Manually trigger a weather check and auto-watering."""
    watered_count = check_and_auto_water(db)
    return {"message": f"Weather check complete. {watered_count} plants auto-watered."}

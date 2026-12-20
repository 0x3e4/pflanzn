"""Soil sensors: readings come in with SENSOR_TOKEN (Home Assistant, ESPHome, a script);
members pick a plant's sensor and see its history."""
import hmac
from datetime import datetime
from typing import List, Optional, Union

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import require_read_access
from app.database import get_db
from app.services import sensors as sensor_service

router = APIRouter()


class ReadingIn(BaseModel):
    sensor: str = Field(..., min_length=1, max_length=120, description="The sensor's id, e.g. its HA entity id")
    moisture: Optional[float] = Field(None, ge=0, le=100, description="Soil moisture in %")
    temperature: Optional[float] = Field(None, ge=-50, le=80, description="°C")
    conductivity: Optional[float] = Field(None, ge=0, le=20000, description="µS/cm")
    battery: Optional[float] = Field(None, ge=0, le=100, description="%")
    at: Optional[datetime] = Field(None, description="When it was measured; default now")


class ReadingsIn(BaseModel):
    readings: List[ReadingIn] = Field(..., min_length=1, max_length=500)


def _require_token(authorization: Optional[str]) -> None:
    if not settings.SENSOR_TOKEN:
        raise HTTPException(status_code=404, detail="Sensors are off (SENSOR_TOKEN is not set).")
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(token.strip().encode(), settings.SENSOR_TOKEN.encode()):
        raise HTTPException(status_code=401, detail="Wrong or missing sensor token",
                            headers={"WWW-Authenticate": "Bearer"})


@router.post("/readings")
def post_readings(
    payload: Union[ReadingsIn, ReadingIn],
    db: Session = Depends(get_db),
    authorization: Optional[str] = Header(None),
):
    """One reading, or {"readings": [...]} for several. Bearer SENSOR_TOKEN."""
    _require_token(authorization)
    readings = payload.readings if isinstance(payload, ReadingsIn) else [payload]
    touched: dict[int, str] = {}
    for reading in readings:
        if not reading.sensor.strip():
            raise HTTPException(status_code=422, detail="A reading needs a sensor id.")
        if all(v is None for v in (reading.moisture, reading.temperature, reading.conductivity, reading.battery)):
            raise HTTPException(status_code=422, detail=f"Reading for '{reading.sensor}' has no values.")
        plants = sensor_service.store(
            db, reading.sensor.strip(), moisture=reading.moisture, temperature=reading.temperature,
            conductivity=reading.conductivity, battery=reading.battery, at=reading.at,
        )
        touched.update({p.id: p.name for p in plants})
    sensor_service.prune(db)
    db.commit()
    return {"stored": len(readings), "plants": [{"id": pid, "name": name} for pid, name in touched.items()]}


@router.get("")
def list_sensors(db: Session = Depends(get_db), _audience: str = Depends(require_read_access)):
    """Every sensor that has reported, with its latest values and the plants using it."""
    return {"enabled": bool(settings.SENSOR_TOKEN), "sensors": [
        {**s, "at": s["at"].isoformat() + "Z"} for s in sensor_service.known_sensors(db)
    ]}


@router.get("/{sensor_id:path}/readings")
def sensor_history(
    sensor_id: str,
    days: int = Query(7, ge=1, le=90),
    db: Session = Depends(get_db),
    _audience: str = Depends(require_read_access),
):
    return [
        {"at": r.recorded_at.isoformat() + "Z", "moisture": r.moisture, "temperature": r.temperature,
         "conductivity": r.conductivity, "battery": r.battery}
        for r in sensor_service.history(db, sensor_id, days)
    ]

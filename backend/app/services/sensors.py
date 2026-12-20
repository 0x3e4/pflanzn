"""Soil sensor readings: store them, keep each plant's latest one, and answer what sensors exist."""
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import Plant, SensorReading
from app.utils.time import as_naive_utc, utcnow

KEEP = timedelta(days=365)


def store(db: Session, sensor_id: str, *, moisture: Optional[float] = None, temperature: Optional[float] = None,
          conductivity: Optional[float] = None, battery: Optional[float] = None,
          at: Optional[datetime] = None) -> list[Plant]:
    """Save one reading and pass its moisture to the plants using that sensor. Returns those plants."""
    when = as_naive_utc(at) if at else utcnow()
    db.add(SensorReading(sensor_id=sensor_id, moisture=moisture, temperature=temperature,
                         conductivity=conductivity, battery=battery, recorded_at=when))
    plants = db.query(Plant).filter(Plant.sensor_id == sensor_id).all()
    if moisture is not None:
        for plant in plants:
            # Readings can arrive out of order (a batch after an outage): keep the newest.
            if plant.moisture_at is None or when >= plant.moisture_at:
                plant.moisture, plant.moisture_at = moisture, when
    return plants


def prune(db: Session) -> int:
    return db.query(SensorReading).filter(SensorReading.recorded_at < utcnow() - KEEP).delete(
        synchronize_session=False)


def latest(db: Session, sensor_id: str) -> Optional[SensorReading]:
    return (db.query(SensorReading)
            .filter(SensorReading.sensor_id == sensor_id, SensorReading.moisture.isnot(None))
            .order_by(SensorReading.recorded_at.desc()).first())


def link_plant(db: Session, plant: Plant) -> None:
    """After a plant's sensor changed: take that sensor's latest moisture (or forget the old one)."""
    reading = latest(db, plant.sensor_id) if plant.sensor_id else None
    plant.moisture = reading.moisture if reading else None
    plant.moisture_at = reading.recorded_at if reading else None


def known_sensors(db: Session) -> list[dict]:
    """Every sensor that ever reported, newest first, with its last reading and the plants using it."""
    last = (db.query(SensorReading.sensor_id, func.max(SensorReading.recorded_at).label("at"))
            .group_by(SensorReading.sensor_id).subquery())
    rows = (db.query(SensorReading)
            .join(last, (SensorReading.sensor_id == last.c.sensor_id) & (SensorReading.recorded_at == last.c.at))
            .order_by(SensorReading.recorded_at.desc()).all())
    plants: dict[str, list[dict]] = {}
    for plant in db.query(Plant).filter(Plant.sensor_id.isnot(None)).all():
        plants.setdefault(plant.sensor_id, []).append({"id": plant.id, "name": plant.name})
    seen = set()
    result = []
    for row in rows:
        if row.sensor_id in seen:
            continue
        seen.add(row.sensor_id)
        result.append({
            "sensor_id": row.sensor_id,
            "moisture": row.moisture,
            "temperature": row.temperature,
            "conductivity": row.conductivity,
            "battery": row.battery,
            "at": row.recorded_at,
            "plants": plants.get(row.sensor_id, []),
        })
    return result


def history(db: Session, sensor_id: str, days: int) -> list[SensorReading]:
    return (db.query(SensorReading)
            .filter(SensorReading.sensor_id == sensor_id, SensorReading.recorded_at >= utcnow() - timedelta(days=days))
            .order_by(SensorReading.recorded_at).all())

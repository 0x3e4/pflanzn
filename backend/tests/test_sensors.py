"""Soil sensors: token-protected ingest, the latest reading on the plant, and the due logic."""
from datetime import date, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes import plants as plant_routes
from app.api.routes import sensors as sensor_routes
from app.models import Base, Plant, PlantWatering, SensorReading
from app.schemas import PlantUpdate
from app.services import care_schedule
from app.services import sensors as sensor_service
from app.utils.time import utcnow

TODAY = date(2026, 6, 20)
NOW = datetime(2026, 6, 20, 9, 0)  # UTC
SUMMER = care_schedule.Season(today=TODAY, winter=False)
TOKEN = "s3cret-token"


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    with patch.object(sensor_service, "utcnow", return_value=NOW), \
         patch.object(sensor_routes.settings, "SENSOR_TOKEN", TOKEN):
        try:
            yield session
        finally:
            session.close()
            engine.dispose()


def _post(db, body, token=TOKEN):
    payload = (sensor_routes.ReadingsIn(**body) if "readings" in body else sensor_routes.ReadingIn(**body))
    return sensor_routes.post_readings(payload, db, f"Bearer {token}" if token else None)


def _plant(**fields):
    base = dict(watering_interval_days=7, winter_watering_interval_days=None, watering_snoozed_until=None,
                sensor_id="sensor.fern", moisture_min=30, moisture=None, moisture_at=None)
    return SimpleNamespace(**{**base, **fields})


# --- due logic ------------------------------------------------------------------------------

def test_dry_reading_makes_it_due_before_the_interval():
    plant = _plant(moisture=20, moisture_at=NOW - timedelta(hours=2))
    assert care_schedule.plant_watering_due(plant, NOW - timedelta(days=1), SUMMER, NOW) == (0, True)


def test_moist_reading_holds_an_overdue_plant_back():
    plant = _plant(moisture=55, moisture_at=NOW - timedelta(hours=2))
    assert care_schedule.plant_watering_due(plant, NOW - timedelta(days=10), SUMMER, NOW) == (1, False)


def test_old_reading_falls_back_to_the_interval():
    plant = _plant(moisture=10, moisture_at=NOW - timedelta(hours=30))
    days, needs = care_schedule.plant_watering_due(plant, NOW - timedelta(days=1), SUMMER, NOW)
    assert needs is False and days > 0


def test_dry_reading_before_the_last_watering_is_ignored():
    plant = _plant(moisture=10, moisture_at=NOW - timedelta(hours=5))
    _days, needs = care_schedule.plant_watering_due(plant, NOW - timedelta(hours=1), SUMMER, NOW)
    assert needs is False


def test_snooze_still_wins_over_a_dry_reading():
    plant = _plant(moisture=10, moisture_at=NOW - timedelta(hours=1), watering_snoozed_until=TODAY + timedelta(days=1))
    assert care_schedule.plant_watering_due(plant, NOW - timedelta(days=9), SUMMER, NOW) == (1, False)


def test_sensor_with_threshold_counts_as_a_schedule_without_interval():
    assert care_schedule.has_watering_schedule(_plant(watering_interval_days=None))
    assert not care_schedule.has_watering_schedule(_plant(watering_interval_days=None, moisture_min=None))
    dry = _plant(watering_interval_days=None, moisture=12, moisture_at=NOW)
    assert care_schedule.plant_watering_due(dry, None, SUMMER, NOW) == (0, True)


# --- ingest ---------------------------------------------------------------------------------

def test_ingest_needs_the_token(db):
    with pytest.raises(HTTPException) as exc:
        _post(db, {"sensor": "sensor.fern", "moisture": 40}, token="wrong")
    assert exc.value.status_code == 401
    with pytest.raises(HTTPException) as exc:
        _post(db, {"sensor": "sensor.fern", "moisture": 40}, token=None)
    assert exc.value.status_code == 401
    with patch.object(sensor_routes.settings, "SENSOR_TOKEN", ""), pytest.raises(HTTPException) as exc:
        _post(db, {"sensor": "sensor.fern", "moisture": 40})
    assert exc.value.status_code == 404


def test_reading_reaches_the_plant_and_keeps_the_newest(db):
    fern = Plant(name="Fern", sensor_id="sensor.fern", moisture_min=30)
    db.add(fern)
    db.commit()
    result = _post(db, {"sensor": "sensor.fern", "moisture": 42.5, "temperature": 21})
    assert result == {"stored": 1, "plants": [{"id": fern.id, "name": "Fern"}]}
    db.refresh(fern)
    assert (fern.moisture, fern.moisture_at) == (42.5, NOW)
    # A late batch with an older reading is stored but leaves the plant's latest value alone.
    _post(db, {"readings": [{"sensor": "sensor.fern", "moisture": 12, "at": "2026-06-20T07:00:00Z"},
                            {"sensor": "sensor.other", "battery": 80}]})
    db.refresh(fern)
    assert fern.moisture == 42.5
    assert db.query(SensorReading).count() == 3


def test_reading_without_values_is_refused(db):
    with pytest.raises(HTTPException) as exc:
        _post(db, {"sensor": "sensor.fern"})
    assert exc.value.status_code == 422
    with pytest.raises(ValidationError):
        sensor_routes.ReadingIn(sensor="x", moisture=140)


def test_old_readings_are_pruned(db):
    db.add(SensorReading(sensor_id="sensor.fern", moisture=50, recorded_at=NOW - timedelta(days=400)))
    db.commit()
    _post(db, {"sensor": "sensor.fern", "moisture": 40})
    assert [r.moisture for r in db.query(SensorReading).all()] == [40]


def test_list_and_history(db):
    db.add(Plant(name="Fern", sensor_id="sensor.fern"))
    db.add_all([
        SensorReading(sensor_id="sensor.fern", moisture=50, recorded_at=NOW - timedelta(days=10)),
        SensorReading(sensor_id="sensor.fern", moisture=35, recorded_at=NOW - timedelta(days=1)),
        SensorReading(sensor_id="sensor.ficus", moisture=60, battery=90, recorded_at=NOW - timedelta(hours=1)),
    ])
    db.commit()
    listing = sensor_routes.list_sensors(db, "member")
    assert listing["enabled"] is True
    assert [s["sensor_id"] for s in listing["sensors"]] == ["sensor.ficus", "sensor.fern"]
    fern = listing["sensors"][1]
    assert fern["moisture"] == 35 and fern["plants"][0]["name"] == "Fern"
    assert fern["at"].endswith("Z")
    history = sensor_routes.sensor_history("sensor.fern", 7, db, "member")
    assert [h["moisture"] for h in history] == [35]


# --- plant edits ----------------------------------------------------------------------------

def test_choosing_a_sensor_takes_its_latest_reading(db):
    fern = Plant(name="Fern", watering_interval_days=7)
    db.add(fern)
    db.add(SensorReading(sensor_id="sensor.fern", moisture=33, recorded_at=NOW - timedelta(hours=3)))
    db.commit()
    plant_routes.update_plant(fern.id, PlantUpdate(sensor_id=" sensor.fern ", moisture_min=25), db, None)
    db.refresh(fern)
    assert (fern.sensor_id, fern.moisture_min, fern.moisture) == ("sensor.fern", 25, 33)
    plant_routes.update_plant(fern.id, PlantUpdate(sensor_id=""), db, None)
    db.refresh(fern)
    assert fern.sensor_id is None and fern.moisture is None


def test_watering_plan_counts_sensor_only_plants(db):
    from app.services import mcp_tools

    db.add(Plant(name="Sensor fern", sensor_id="sensor.fern", moisture_min=30, moisture=10,
                 moisture_at=utcnow()))
    db.add(Plant(name="Loose"))
    db.add(PlantWatering(plant_id=1, watered_at=utcnow() - timedelta(days=3)))
    db.commit()
    ctx = mcp_tools.ToolContext(db=db, user=None, scopes=set())
    plan = mcp_tools.get_watering_plan(ctx, {})
    assert plan["plants_without_schedule"] == 1
    assert [(p["plant"], p["days_until_due"], p["soil_moisture_percent"]) for p in plan["plan"]] == [
        ("Sensor fern", 0, 10)]

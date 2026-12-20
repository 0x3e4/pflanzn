"""Care events: repotted, pruned, pests, treated, propagated, other."""
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes import plants as plant_routes
from app.api.routes.statistics import build_recent
from app.core.config import settings
from app.models import Base, Plant, PlantCareEvent
from app.schemas import PlantCareEventCreate
from app.services import care_context, mcp_tools
from app.services.mcp_tools import ToolContext, ToolError

NOW = datetime(2026, 11, 8, 10, 0)


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _plant(db, name="Monstera"):
    plant = Plant(name=name)
    db.add(plant)
    db.commit()
    return plant


def test_log_and_delete_a_care_event(db):
    plant = _plant(db)
    aware = datetime(2026, 11, 1, 15, 0, tzinfo=timezone(timedelta(hours=1)))
    event = plant_routes.log_care_event(
        plant.id, PlantCareEventCreate(kind="repotted", note="  14 cm pot  ", happened_at=aware), db, None
    )
    assert (event.kind, event.note) == ("repotted", "14 cm pot")
    assert event.happened_at == datetime(2026, 11, 1, 14, 0)  # stored as naive UTC

    plant_routes.delete_care_event(plant.id, event.id, db, None)
    assert db.query(PlantCareEvent).count() == 0
    with pytest.raises(HTTPException) as missing:
        plant_routes.delete_care_event(plant.id, event.id, db, None)
    assert missing.value.status_code == 404


def test_unknown_kind_is_rejected():
    with pytest.raises(ValidationError):
        PlantCareEventCreate(kind="watered")


def test_care_events_in_the_feed_and_last_care(db):
    plant = _plant(db)
    db.add(PlantCareEvent(plant_id=plant.id, kind="pests", note="spider mites", happened_at=NOW - timedelta(days=3)))
    db.add(PlantCareEvent(plant_id=plant.id, kind="repotted", happened_at=NOW - timedelta(days=400)))
    db.add(PlantCareEvent(plant_id=plant.id, kind="repotted", happened_at=NOW - timedelta(days=30)))
    db.commit()

    feed = plant_routes.get_plant_activities(plant.id, db, limit=20, offset=0, types="care_event")
    assert [a["activity_data"]["kind"] for a in feed] == ["pests", "repotted", "repotted"]
    assert feed[0]["activity_data"]["note"] == "spider mites"

    last = plant_routes.last_care_events(db, plant.id)
    assert set(last) == {"pests", "repotted"}
    assert last["repotted"].astimezone(timezone.utc).replace(tzinfo=None) == NOW - timedelta(days=30)


def test_home_feed_names_the_kind(db):
    plant = _plant(db)
    db.add(PlantCareEvent(plant_id=plant.id, kind="pruned", note="cut back", happened_at=NOW - timedelta(hours=2)))
    db.commit()
    with patch.object(settings, "TZ", "Europe/Vienna"):
        events = build_recent(db, member=True, now_utc=NOW)["events"]
    assert (events[0]["type"], events[0]["kind"], events[0]["detail"]) == ("care_event", "pruned", "cut back")


def test_mcp_log_care_event(db):
    fern, ficus = _plant(db, "Fern"), _plant(db, "Ficus")
    ctx = ToolContext(db=db, user=None, scopes={"pflanzn:read", "pflanzn:write"})
    result = mcp_tools.log_care_event(ctx, {"plant_ids": [fern.id, ficus.id], "kind": "treated", "note": "neem oil"})
    assert result["kind"] == "treated" and len(result["logged"]) == 2
    assert db.query(PlantCareEvent).filter_by(note="neem oil").count() == 2

    with pytest.raises(ToolError):
        mcp_tools.log_care_event(ctx, {"plant_ids": [fern.id], "kind": "watered"})
    with pytest.raises(ToolError):
        mcp_tools.log_care_event(ctx, {"plant_ids": [fern.id]})


def test_care_facts_name_repotting_and_recent_events(db):
    plant = _plant(db)
    with patch.object(care_context, "utcnow", return_value=NOW):
        facts = care_context._care_event_facts([
            PlantCareEvent(kind="repotted", happened_at=NOW - timedelta(days=400)),
            PlantCareEvent(kind="pests", note="thrips  on\nleaves", happened_at=NOW - timedelta(days=10)),
        ])
    assert facts[0] == f"Last repotted: {(NOW - timedelta(days=400)).date().isoformat()}."
    assert facts[1] == f"Recent care: {(NOW - timedelta(days=10)).date().isoformat()} pests found (thrips on leaves)."
    assert plant.id

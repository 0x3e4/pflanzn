"""Plant sitter links: managed by members, used without an account until they expire."""
from datetime import date, datetime, timedelta
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes import plants as plant_routes
from app.api.routes import sitter
from app.models import Base, Plant, PlantNote, PlantWatering, SitterLink, User
from app.schemas import SitterLinkCreate, SitterNote, SitterPlantAction, SitterWater
from app.services import care_schedule

TODAY = date(2026, 12, 20)
NOW = datetime(2026, 12, 20, 9, 0)  # UTC


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    with patch.object(care_schedule, "local_today", return_value=TODAY), \
         patch.object(sitter, "utcnow", return_value=NOW), \
         patch.object(sitter.app_settings, "floor_plans_enabled", return_value=False), \
         patch.object(care_schedule, "winter_months", return_value=(11, 2)):
        try:
            yield session
        finally:
            session.close()
            engine.dispose()


@pytest.fixture
def owner(db):
    user = User(username="ann", email="ann@example.com", role="user")
    db.add(user)
    db.commit()
    return user


def _plants(db):
    fern = Plant(name="Fern", watering_interval_days=3, watering_amount="plenty")
    cactus = Plant(name="Cactus", watering_interval_days=30)
    loose = Plant(name="No schedule")
    gone = Plant(name="Archived", watering_interval_days=2, is_archived=True)
    db.add_all([fern, cactus, loose, gone])
    db.flush()
    db.add(PlantWatering(plant_id=cactus.id, watered_at=NOW - timedelta(days=2)))
    db.commit()
    return fern, cactus


def _create(db, owner, **fields):
    payload = SitterLinkCreate(**{"name": "Bob", "until": TODAY + timedelta(days=10), **fields})
    return sitter.create_link(payload, db, owner)


def test_create_list_and_delete(db, owner):
    with patch.object(sitter.settings, "TZ", "Europe/Vienna"):
        link = _create(db, owner, message="Water the fern from below.")
    assert len(link.token) >= 30 and link.created_by == "ann"
    # Until the end of Dec 30 in Vienna: 23:00 UTC.
    assert link.expires_at == datetime(2026, 12, 30, 23, 0)
    assert [item.name for item in sitter.list_links(db, owner)] == ["Bob"]
    sitter.delete_link(link.id, db, owner)
    assert db.query(SitterLink).count() == 0


@pytest.mark.parametrize("until", [TODAY - timedelta(days=1), TODAY + timedelta(days=121)])
def test_the_last_day_must_be_ahead_and_near(db, owner, until):
    with pytest.raises(HTTPException) as refused:
        _create(db, owner, until=until)
    assert refused.value.status_code == 400


def test_a_name_is_required():
    with pytest.raises(ValidationError):
        SitterLinkCreate(name="", until=TODAY)


def test_view_lists_scheduled_active_plants_due_first(db, owner):
    _plants(db)
    link = _create(db, owner)
    view = sitter.sitter_view(link.token, db)
    assert view["name"] == "Bob"
    assert [(p["name"], p["needs_water"]) for p in view["plants"]] == [("Fern", True), ("Cactus", False)]
    assert view["plants"][0]["amount"] == "plenty"
    assert db.query(SitterLink).one().last_used_at == NOW


def test_unknown_and_expired_links_are_refused(db, owner):
    with pytest.raises(HTTPException) as unknown:
        sitter.sitter_view("nope", db)
    assert unknown.value.status_code == 404
    link = _create(db, owner)
    db.query(SitterLink).one().expires_at = NOW - timedelta(minutes=1)
    db.commit()
    with pytest.raises(HTTPException) as expired:
        sitter.sitter_view(link.token, db)
    assert expired.value.status_code == 410


def test_water_postpone_and_note(db, owner):
    fern, cactus = _plants(db)
    link = _create(db, owner)
    fern.watering_snoozed_until = TODAY + timedelta(days=1)
    db.commit()

    assert sitter.sitter_water(link.token, SitterWater(plant_ids=[fern.id, fern.id]), db) == {"watered": [fern.id]}
    watering = db.query(PlantWatering).filter_by(plant_id=fern.id).one()
    assert (watering.sitter, watering.user_id, watering.amount) == ("Bob", owner.id, "plenty")
    assert db.get(Plant, fern.id).watering_snoozed_until is None

    feed = plant_routes.get_plant_activities(fern.id, db, limit=5, offset=0, types="watering")
    assert feed[0]["activity_data"]["sitter"] == "Bob" and feed[0]["activity_data"]["is_auto_watered"] is False

    sitter.sitter_postpone(link.token, SitterPlantAction(plant_id=cactus.id), db)
    assert db.get(Plant, cactus.id).watering_snoozed_until == TODAY + timedelta(days=1)

    sitter.sitter_note(link.token, SitterNote(plant_id=cactus.id, text=" Yellow leaf "), db)
    assert db.query(PlantNote).one().note_text == "From Bob (plant sitter): Yellow leaf"


def test_only_plants_on_the_link_can_be_touched(db, owner):
    _plants(db)
    link = _create(db, owner)
    loose = db.query(Plant).filter_by(name="No schedule").one()
    archived = db.query(Plant).filter_by(name="Archived").one()
    for plant_id in (loose.id, archived.id, 9999):
        with pytest.raises(HTTPException) as refused:
            sitter.sitter_water(link.token, SitterWater(plant_ids=[plant_id]), db)
        assert refused.value.status_code == 404
    assert db.query(PlantWatering).count() == 1  # only the cactus' old one

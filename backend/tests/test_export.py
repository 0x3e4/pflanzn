"""The ZIP export: plants.json, the CSVs and the photos."""
import csv
import io
import json
import os
import zipfile
from datetime import datetime
from unittest.mock import patch

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.models import Base, Plant, PlantCareEvent, PlantImage, PlantNote, PlantWatering, Tag
from app.services.export import build_export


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


def _collection(db, uploads):
    fern = Plant(name="Boston Fern", species="Nephrolepis exaltata", watering_interval_days=4, toxic_to_pets=False)
    fern.tags = [Tag(name="bathroom")]
    db.add(fern)
    db.flush()
    db.add(PlantWatering(plant_id=fern.id, watered_at=datetime(2026, 12, 1, 8, 0), amount="plenty"))
    db.add(PlantWatering(plant_id=fern.id, watered_at=datetime(2026, 12, 5, 8, 0), rainfall_mm=6.5))
    db.add(PlantCareEvent(plant_id=fern.id, kind="repotted", note="14 cm, peat-free",
                          happened_at=datetime(2026, 11, 2, 9, 0)))
    db.add(PlantNote(plant_id=fern.id, note_text='Brown tips, "too dry"?', created_at=datetime(2026, 12, 3, 9, 0)))
    os.makedirs(os.path.join(uploads, "plants"))
    with open(os.path.join(uploads, "plants", "abc_original.webp"), "wb") as f:
        f.write(b"RIFFxxxxWEBP")
    db.add(PlantImage(plant_id=fern.id, image_path="plants/abc", uploaded_at=datetime(2026, 12, 4, 10, 0)))
    db.add(PlantImage(plant_id=fern.id, image_path="plants/gone", uploaded_at=datetime(2026, 12, 4, 11, 0)))
    db.commit()
    return fern


def _open(path):
    archive = zipfile.ZipFile(path)
    return archive, set(archive.namelist())


def test_export_holds_json_csvs_and_photos(db, tmp_path):
    uploads = str(tmp_path / "uploads")
    fern = _collection(db, uploads)
    with patch.object(settings, "UPLOAD_FOLDER", uploads):
        path, counts = build_export(db, include_photos=True)
    try:
        assert counts == {"plants": 1, "photos": 1, "missing_photos": 1}
        archive, names = _open(path)
        photo = f"photos/{fern.id}-boston-fern/2026-12-04-1.webp"
        assert {"plants.json", "plants.csv", "waterings.csv", "fertilizings.csv", "care_events.csv",
                "notes.csv", "README.txt", photo} <= names
        assert archive.read(photo) == b"RIFFxxxxWEBP"

        data = json.loads(archive.read("plants.json"))
        plant = data["plants"][0]
        assert plant["name"] == "Boston Fern" and plant["tags"] == ["bathroom"]
        assert plant["toxic_to_pets"] is False and plant["watering_interval_days"] == 4
        assert [w["source"] for w in plant["waterings"]] == ["manual", "weather"]
        assert plant["waterings"][0]["at"] == "2026-12-01T08:00:00Z"
        assert plant["care_events"] == [{"at": "2026-11-02T09:00:00Z", "kind": "repotted",
                                          "note": "14 cm, peat-free", "by": None}]
        assert [p["file"] for p in plant["photos"]] == [photo, None]

        rows = list(csv.reader(io.StringIO(archive.read("notes.csv").decode())))
        assert rows[1][3] == 'Brown tips, "too dry"?'  # quoted correctly
        waterings = list(csv.DictReader(io.StringIO(archive.read("waterings.csv").decode())))
        assert waterings[1]["rainfall_mm"] == "6.5" and waterings[1]["source"] == "weather"
        archive.close()
    finally:
        os.unlink(path)


def test_export_without_photos(db, tmp_path):
    uploads = str(tmp_path / "uploads")
    _collection(db, uploads)
    with patch.object(settings, "UPLOAD_FOLDER", uploads):
        path, counts = build_export(db, include_photos=False)
    try:
        archive, names = _open(path)
        assert counts["photos"] == 0 and not any(n.startswith("photos/") for n in names)
        assert json.loads(archive.read("plants.json"))["photos_included"] is False
        archive.close()
    finally:
        os.unlink(path)


def test_export_needs_an_admin():
    from fastapi import HTTPException

    from app.core import security

    member = type("U", (), {"role": "user"})()
    with patch.object(security, "AUTH_MODE", "local"), pytest.raises(HTTPException) as refused:
        security.require_admin_write(member)
    assert refused.value.status_code == 403

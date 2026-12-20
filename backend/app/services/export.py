"""The whole collection as one ZIP: plants.json with everything, a CSV per log, the photos.

Built into a temporary file (photos can make it large), streamed out and deleted afterwards.
Times are UTC (ISO 8601 with Z) in the JSON and the CSVs, so a spreadsheet or a script never
has to guess the server's timezone.
"""
from __future__ import annotations

import csv
import io
import json
import os
import re
import tempfile
import zipfile
from datetime import datetime
from typing import Any, Iterable, Optional

from sqlalchemy.orm import Session, selectinload

from app.core.config import APP_VERSION, settings
from app.models import (
    Plant,
    PlantCareAdvice,
    PlantCareEvent,
    PlantFertilizing,
    PlantImage,
    PlantNote,
    PlantWatering,
    Tag,
    User,
)
from app.utils.time import utcnow
from app.utils.uploads import resolve_upload_path

# Plant columns copied as they are (the rest is nested or derived).
PLANT_FIELDS = (
    "id", "name", "species", "description", "is_archived", "archive_reason", "is_outdoor", "reaches_rain",
    "watering_interval_days", "winter_watering_interval_days", "watering_amount", "watering_snoozed_until",
    "fertilizing_interval_days", "fertilize_in_winter", "toxic_to_pets", "toxic_to_people",
    "sensor_id", "moisture_min", "moisture", "moisture_at",
)


def _utc(value: Optional[datetime]) -> Optional[str]:
    return value.replace(microsecond=0).isoformat() + "Z" if isinstance(value, datetime) else None


def _plain(value: Any) -> Any:
    if isinstance(value, datetime):
        return _utc(value)
    if hasattr(value, "isoformat"):  # date
        return value.isoformat()
    return value


def _slug(name: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9]+", "-", name or "").strip("-").lower()
    return slug[:40] or "plant"


def _csv(header: list[str], rows: Iterable[list[Any]]) -> str:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(header)
    for row in rows:
        writer.writerow(["" if v is None else _plain(v) for v in row])
    return out.getvalue()


def _photo_file(image: PlantImage) -> Optional[tuple[str, str]]:
    """(absolute path, extension) of the largest stored version, confined to UPLOAD_FOLDER."""
    base = os.path.realpath(settings.UPLOAD_FOLDER)
    try:
        path, _media = resolve_upload_path(image.image_path, prefer_size="original")
    except Exception:
        return None
    real = os.path.realpath(path)
    if os.path.commonpath([base, real]) != base or not os.path.isfile(real):
        return None
    return real, os.path.splitext(real)[1].lower() or ".jpg"


def build_export(db: Session, include_photos: bool = True) -> tuple[str, dict]:
    """Write the ZIP to a temporary file. Returns (path, counts); the caller deletes the file."""
    users = dict(db.query(User.id, User.username).all())
    plants = (
        db.query(Plant)
        .options(selectinload(Plant.tags))
        .order_by(Plant.id)
        .all()
    )
    names = {p.id: p.name for p in plants}

    def by_plant(model, order_column):
        grouped: dict[int, list] = {}
        for row in db.query(model).order_by(order_column).all():
            grouped.setdefault(row.plant_id, []).append(row)
        return grouped

    waterings = by_plant(PlantWatering, PlantWatering.watered_at)
    fertilizings = by_plant(PlantFertilizing, PlantFertilizing.fertilized_at)
    care_events = by_plant(PlantCareEvent, PlantCareEvent.happened_at)
    notes = by_plant(PlantNote, PlantNote.created_at)
    advice = by_plant(PlantCareAdvice, PlantCareAdvice.generated_at)
    images = by_plant(PlantImage, PlantImage.uploaded_at)

    fd, path = tempfile.mkstemp(prefix="pflanzn-export-", suffix=".zip")
    os.close(fd)
    counts = {"plants": len(plants), "photos": 0, "missing_photos": 0}
    try:
        with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            photo_names: dict[int, str] = {}
            if include_photos:
                for plant in plants:
                    folder = f"photos/{plant.id}-{_slug(plant.name)}"
                    for image in images.get(plant.id, []):
                        found = _photo_file(image)
                        if not found:
                            counts["missing_photos"] += 1
                            continue
                        stamp = image.uploaded_at.strftime("%Y-%m-%d") if image.uploaded_at else "undated"
                        name = f"{folder}/{stamp}-{image.id}{found[1]}"
                        # Photos are compressed already: store them as they are.
                        archive.write(found[0], name, compress_type=zipfile.ZIP_STORED)
                        photo_names[image.id] = name
                        counts["photos"] += 1

            data = []
            for plant in plants:
                entry = {field: _plain(getattr(plant, field, None)) for field in PLANT_FIELDS}
                entry["tags"] = sorted(t.name for t in plant.tags)
                entry["waterings"] = [
                    {"at": _utc(w.watered_at), "amount": w.amount,
                     "source": "weather" if w.user_id is None and w.rainfall_mm is not None else "manual",
                     "rainfall_mm": w.rainfall_mm, "snowfall_cm": w.snowfall_cm, "by": users.get(w.user_id),
                     "sitter": w.sitter}
                    for w in waterings.get(plant.id, [])
                ]
                entry["fertilizings"] = [
                    {"at": _utc(f.fertilized_at), "by": users.get(f.user_id)} for f in fertilizings.get(plant.id, [])
                ]
                entry["care_events"] = [
                    {"at": _utc(e.happened_at), "kind": e.kind, "note": e.note, "by": users.get(e.user_id)}
                    for e in care_events.get(plant.id, [])
                ]
                entry["notes"] = [
                    {"at": _utc(n.created_at), "text": n.note_text, "remind_at": _utc(n.remind_at),
                     "by": users.get(n.user_id)}
                    for n in notes.get(plant.id, [])
                ]
                entry["care_advice"] = [
                    {"at": _utc(a.generated_at), "text": a.advice_text} for a in advice.get(plant.id, [])
                ]
                entry["photos"] = [
                    {"at": _utc(i.uploaded_at), "file": photo_names.get(i.id)} for i in images.get(plant.id, [])
                ]
                data.append(entry)

            meta = {
                "app": "Pflanzn",
                "version": APP_VERSION,
                "exported_at": _utc(utcnow()),
                "timezone": settings.TZ,
                "photos_included": include_photos,
                "tags": sorted(name for (name,) in db.query(Tag.name).all()),
            }
            archive.writestr("plants.json", json.dumps({**meta, "plants": data}, ensure_ascii=False, indent=2))

            archive.writestr("plants.csv", _csv(
                list(PLANT_FIELDS) + ["tags", "waterings", "last_watered_utc", "last_fertilized_utc", "photos"],
                (
                    [getattr(p, f, None) for f in PLANT_FIELDS]
                    + [", ".join(sorted(t.name for t in p.tags)),
                       len(waterings.get(p.id, [])),
                       waterings[p.id][-1].watered_at if waterings.get(p.id) else None,
                       fertilizings[p.id][-1].fertilized_at if fertilizings.get(p.id) else None,
                       len(images.get(p.id, []))]
                    for p in plants
                ),
            ))
            archive.writestr("waterings.csv", _csv(
                ["plant_id", "plant", "watered_at_utc", "amount", "source", "rainfall_mm", "snowfall_cm", "by",
                 "sitter"],
                (
                    [w.plant_id, names.get(w.plant_id), w.watered_at, w.amount,
                     "weather" if w.user_id is None and w.rainfall_mm is not None else "manual",
                     w.rainfall_mm, w.snowfall_cm, users.get(w.user_id), w.sitter]
                    for rows in waterings.values() for w in rows
                ),
            ))
            archive.writestr("fertilizings.csv", _csv(
                ["plant_id", "plant", "fertilized_at_utc", "by"],
                ([f.plant_id, names.get(f.plant_id), f.fertilized_at, users.get(f.user_id)]
                 for rows in fertilizings.values() for f in rows),
            ))
            archive.writestr("care_events.csv", _csv(
                ["plant_id", "plant", "happened_at_utc", "kind", "note", "by"],
                ([e.plant_id, names.get(e.plant_id), e.happened_at, e.kind, e.note, users.get(e.user_id)]
                 for rows in care_events.values() for e in rows),
            ))
            archive.writestr("notes.csv", _csv(
                ["plant_id", "plant", "created_at_utc", "text", "remind_at_utc", "by"],
                ([n.plant_id, names.get(n.plant_id), n.created_at, n.note_text, n.remind_at, users.get(n.user_id)]
                 for rows in notes.values() for n in rows),
            ))
            archive.writestr("README.txt", README.format(**meta, plants=len(plants), photos=counts["photos"]))
    except Exception:
        os.unlink(path)
        raise
    return path, counts


README = """Pflanzn export
==============

Version {version}, exported {exported_at} (times in this export are UTC; the server runs in {timezone}).
{plants} plants, {photos} photos.

plants.json       every plant with its schedule, tags, waterings, fertilizing, care events
                  (repotting, pruning, pests ...), notes, care advice and photo files
plants.csv        one row per plant
waterings.csv     every watering, by hand ("manual") or by rain and snow ("weather")
fertilizings.csv  every fertilizing
care_events.csv   repotting, pruning, pests, treatments, propagation
notes.csv         notes and reminders
photos/           the photos, one folder per plant (when included)
"""

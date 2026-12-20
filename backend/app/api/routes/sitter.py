"""Plant sitter links.

Members create a link for whoever looks after the plants while they're away (`/api/sitter-links`).
The link itself (`/api/sitter/{token}`) needs no account: it lists the plants with a watering
schedule, shows a photo of each so they can be told apart, and lets the sitter water them,
postpone one whose soil is still moist and leave a note. Nothing else, and only until it expires.
"""
import secrets
from datetime import datetime, time, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import require_write_access
from app.database import get_db
from app.models import Plant, PlantImage, PlantNote, PlantWatering, SitterLink, User
from app.schemas import SitterLinkCreate, SitterLinkResponse, SitterNote, SitterPlantAction, SitterWater
from app.services import app_settings, care_schedule
from app.services import floor_plan_rooms as rooms_service
from app.utils.time import utcnow
from app.utils.uploads import resolve_upload_path

manage_router = APIRouter()
public_router = APIRouter()

MAX_DAYS = 120
TOKEN_BYTES = 24


def _tz() -> ZoneInfo:
    try:
        return ZoneInfo(settings.TZ)
    except Exception:
        return ZoneInfo("UTC")


def _response(link: SitterLink) -> SitterLinkResponse:
    return SitterLinkResponse(
        id=link.id, token=link.token, name=link.name, message=link.message, expires_at=link.expires_at,
        created_at=link.created_at or utcnow(), last_used_at=link.last_used_at,
        created_by=link.created_by.username if link.created_by else None,
    )


# ── Managing links (members) ────────────────────────────────────────────────

@manage_router.get("", response_model=list[SitterLinkResponse])
def list_links(db: Session = Depends(get_db), _user: Optional[User] = Depends(require_write_access)):
    links = db.query(SitterLink).order_by(SitterLink.expires_at.desc()).all()
    return [_response(link) for link in links]


@manage_router.post("", response_model=SitterLinkResponse)
def create_link(
    payload: SitterLinkCreate,
    db: Session = Depends(get_db),
    user: Optional[User] = Depends(require_write_access),
):
    today = care_schedule.local_today()
    if payload.until < today:
        raise HTTPException(status_code=400, detail="The last day can't be in the past.")
    if payload.until > today + timedelta(days=MAX_DAYS):
        raise HTTPException(status_code=400, detail=f"A sitter link lasts at most {MAX_DAYS} days.")
    # Until the end of that day, local time.
    end = datetime.combine(payload.until + timedelta(days=1), time.min, tzinfo=_tz())
    link = SitterLink(
        token=secrets.token_urlsafe(TOKEN_BYTES),
        name=payload.name.strip(),
        message=(payload.message or "").strip() or None,
        expires_at=end.astimezone(timezone.utc).replace(tzinfo=None),
        created_at=utcnow(),
        created_by_id=user.id if user else None,
    )
    db.add(link)
    db.commit()
    db.refresh(link)
    return _response(link)


@manage_router.delete("/{link_id}", status_code=204)
def delete_link(link_id: int, db: Session = Depends(get_db), _user: Optional[User] = Depends(require_write_access)):
    link = db.query(SitterLink).filter(SitterLink.id == link_id).first()
    if not link:
        raise HTTPException(status_code=404, detail="Sitter link not found")
    db.delete(link)
    db.commit()


# ── The sitter's side (the token is the only key) ───────────────────────────

def _link(db: Session, token: str) -> SitterLink:
    link = db.query(SitterLink).filter(SitterLink.token == token).first() if token else None
    if not link:
        raise HTTPException(status_code=404, detail="This sitter link doesn't exist (any more).")
    if link.expires_at < utcnow():
        raise HTTPException(status_code=410, detail="This sitter link has expired.")
    return link


def _scheduled_plants(db: Session) -> list[Plant]:
    plants = (
        db.query(Plant)
        .filter(or_(Plant.is_archived == False, Plant.is_archived.is_(None)),  # noqa: E712
                or_(Plant.watering_interval_days.isnot(None), Plant.sensor_id.isnot(None)))
        .order_by(Plant.name)
        .all()
    )
    return [p for p in plants if care_schedule.has_watering_schedule(p)]


def _plant(db: Session, plant_id: int) -> Plant:
    plant = next((p for p in _scheduled_plants(db) if p.id == plant_id), None)
    if plant is None:
        raise HTTPException(status_code=404, detail="Not one of the plants on this link.")
    return plant


@public_router.get("/{token}")
def sitter_view(token: str, db: Session = Depends(get_db)):
    link = _link(db, token)
    link.last_used_at = utcnow()
    db.commit()

    plants = _scheduled_plants(db)
    ids = [p.id for p in plants]
    last_watered = dict(
        db.query(PlantWatering.plant_id, func.max(PlantWatering.watered_at))
        .filter(PlantWatering.plant_id.in_(ids)).group_by(PlantWatering.plant_id).all()
    ) if ids else {}
    with_photo = {
        pid for (pid,) in db.query(PlantImage.plant_id).filter(PlantImage.plant_id.in_(ids)).distinct().all()
    } if ids else set()
    plans = rooms_service.load_index(db) if app_settings.floor_plans_enabled(db) else None
    season = care_schedule.Season.now(db)
    tz = _tz()

    entries = []
    for plant in plants:
        days, needs = care_schedule.plant_watering_due(plant, last_watered.get(plant.id), season)
        room = plans.room_of(plant) if plans else None
        watered = last_watered.get(plant.id)
        entries.append({
            "id": plant.id,
            "name": plant.name,
            "species": plant.species,
            "amount": plant.watering_amount,
            "interval_days": care_schedule.watering_interval(plant, season.winter),
            "days_until_due": days,
            "needs_water": needs,
            "postponed": bool(plant.watering_snoozed_until and plant.watering_snoozed_until > season.today),
            "last_watered": watered.replace(tzinfo=timezone.utc).astimezone(tz).isoformat() if watered else None,
            "outdoor": bool(plant.is_outdoor),
            "room": room.name if room else None,
            "floor_plan": plans.names.get(plant.floor_plan_id) if plans and plant.floor_plan_id else None,
            "toxic_to_pets": plant.toxic_to_pets,
            "has_photo": plant.id in with_photo,
        })
    entries.sort(key=lambda e: (e["days_until_due"], e["name"].lower()))
    return {
        "name": link.name,
        "message": link.message,
        "expires_at": link.expires_at.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z"),
        "timezone": settings.TZ,
        "plants": entries,
    }


@public_router.get("/{token}/photo/{plant_id}")
def sitter_photo(token: str, plant_id: int, db: Session = Depends(get_db)):
    _link(db, token)
    plant = _plant(db, plant_id)
    image = (db.query(PlantImage).filter(PlantImage.plant_id == plant.id)
             .order_by(PlantImage.uploaded_at.desc()).first())
    if not image:
        raise HTTPException(status_code=404, detail="No photo")
    try:
        path, media_type = resolve_upload_path(image.image_path, prefer_size="medium")
    except Exception:
        raise HTTPException(status_code=404, detail="No photo")
    return FileResponse(path, media_type=media_type, headers={"Cache-Control": "private, max-age=3600"})


@public_router.post("/{token}/water")
def sitter_water(token: str, payload: SitterWater, db: Session = Depends(get_db)):
    link = _link(db, token)
    plants = {p.id: p for p in _scheduled_plants(db)}
    unknown = [pid for pid in payload.plant_ids if pid not in plants]
    if unknown:
        raise HTTPException(status_code=404, detail="Not one of the plants on this link.")
    now = utcnow()
    for pid in dict.fromkeys(payload.plant_ids):
        plant = plants[pid]
        db.add(PlantWatering(plant_id=pid, watered_at=now, amount=plant.watering_amount,
                             user_id=link.created_by_id, sitter=link.name))
        plant.watering_snoozed_until = None
    link.last_used_at = now
    db.commit()
    return {"watered": list(dict.fromkeys(payload.plant_ids))}


@public_router.post("/{token}/postpone")
def sitter_postpone(token: str, payload: SitterPlantAction, db: Session = Depends(get_db)):
    """Soil still moist: ask again tomorrow."""
    link = _link(db, token)
    plant = _plant(db, payload.plant_id)
    plant.watering_snoozed_until = care_schedule.local_today() + timedelta(days=1)
    link.last_used_at = utcnow()
    db.commit()
    return {"postponed_until": plant.watering_snoozed_until.isoformat()}


@public_router.post("/{token}/note")
def sitter_note(token: str, payload: SitterNote, db: Session = Depends(get_db)):
    """Something the owner should know ("yellow leaves on the left"), on the plant's timeline."""
    link = _link(db, token)
    plant = _plant(db, payload.plant_id)
    db.add(PlantNote(plant_id=plant.id, note_text=f"From {link.name} (plant sitter): {payload.text.strip()}",
                     created_at=utcnow(), user_id=link.created_by_id))
    link.last_used_at = utcnow()
    db.commit()
    return {"ok": True}

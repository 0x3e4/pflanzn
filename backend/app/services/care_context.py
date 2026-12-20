"""What the care helper tells the model about a plant, shared by every provider:
the prompt (plant data, history, notes, Pl@ntNet facts) and the latest photos."""
import base64
import logging
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Optional
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import Plant
from app.services import plant_reference
from app.services.prompt_config import PromptConfig
from app.utils.time import utcnow
from app.utils.uploads import resolve_upload_path

logger = logging.getLogger(__name__)

MAX_IMAGES = 3


@dataclass
class CareImage:
    data: str  # base64
    media_type: str
    taken: str  # YYYY-MM-DD


@dataclass
class CareContext:
    prompt: str
    images: list[CareImage] = field(default_factory=list)
    reference: Optional[plant_reference.PlantReference] = None


def _today() -> str:
    try:
        return datetime.now(ZoneInfo(settings.TZ)).strftime("%Y-%m-%d")
    except Exception:
        return datetime.now().strftime("%Y-%m-%d")


def _load_images(plant: Plant, max_images: int) -> list[CareImage]:
    images = []
    for image in sorted(plant.images, key=lambda img: img.uploaded_at, reverse=True):
        if len(images) >= max_images:
            break
        try:
            path, media_type = resolve_upload_path(image.image_path)
            with open(path, "rb") as f:
                data = base64.b64encode(f.read()).decode("utf-8")
        except OSError:
            logger.warning(f"Care helper: skipping unreadable image {image.image_path}")
            continue
        images.append(CareImage(data, media_type, image.uploaded_at.strftime("%Y-%m-%d")))
    return images


def _watering_text(w) -> str:
    """"2026-12-01 (snow)", "2026-11-20 (rain)", "2026-11-18 (a little)"."""
    if w.rainfall_mm:
        kind = "snow" if w.snowfall_cm else "rain"
    else:
        kind = {"little": "a little", "moderate": "moderate", "plenty": "plenty"}.get(w.amount or "")
    return w.watered_at.strftime("%Y-%m-%d") + (f" ({kind})" if kind else "")


def care_facts(db: Session, plant: Plant) -> list[str]:
    """Schedule and plant facts for the prompt, one sentence each (only what is known)."""
    from app.services import care_schedule

    season = care_schedule.Season.now(db)
    start, end = care_schedule.winter_months(db)
    facts = [f"Season: {'winter' if season.winter else 'growing season'} "
             f"(winter here is month {start} to month {end})."]
    winter_interval = getattr(plant, "winter_watering_interval_days", None)
    if winter_interval:
        facts.append(f"Watering interval in winter: every {winter_interval} days.")
    snoozed = getattr(plant, "watering_snoozed_until", None)
    if snoozed and snoozed > season.today:
        facts.append(f"The owner found the soil still moist and postponed watering until {snoozed.isoformat()}.")
    fertilizing_interval = getattr(plant, "fertilizing_interval_days", None)
    if fertilizing_interval:
        facts.append(
            f"Fertilizing schedule: every {fertilizing_interval} days"
            + (", also in winter." if getattr(plant, "fertilize_in_winter", None) else ", paused in winter.")
        )
    moisture = care_schedule.fresh_moisture(plant)
    if moisture is not None:
        threshold = getattr(plant, "moisture_min", None)
        facts.append(f"Soil sensor reads {moisture:.0f} % moisture now"
                     + (f"; it is watered below {threshold} %." if threshold else "."))
    for attribute, who in (("toxic_to_pets", "pets"), ("toxic_to_people", "people")):
        flag = getattr(plant, attribute, None)
        if flag is not None:
            facts.append(f"Toxic to {who}: {'yes' if flag else 'no'}.")
    facts.extend(_care_event_facts(getattr(plant, "care_events", None) or []))
    return facts


CARE_EVENT_WORDS = {
    "repotted": "repotted", "pruned": "pruned", "pests": "pests found", "treated": "treated",
    "propagated": "propagated", "other": "care",
}


def _care_event_facts(events: list) -> list[str]:
    """When it was last repotted, and the care events of the last half year (pests, treatments, ...)."""
    events = sorted((e for e in events if e.happened_at), key=lambda e: e.happened_at, reverse=True)
    facts = []
    repotted = next((e for e in events if e.kind == "repotted"), None)
    if repotted:
        facts.append(f"Last repotted: {repotted.happened_at.date().isoformat()}.")
    cutoff = utcnow() - timedelta(days=183)
    recent = [e for e in events if e.happened_at >= cutoff][:6]
    if recent:
        facts.append("Recent care: " + "; ".join(
            f"{e.happened_at.date().isoformat()} {CARE_EVENT_WORDS.get(e.kind, e.kind)}"
            + (f" ({' '.join(e.note.split())[:200]})" if e.note else "")
            for e in recent
        ) + ".")
    return facts


def build_care_context(db: Session, plant_id: int, user_message: Optional[str] = None,
                       max_images: int = MAX_IMAGES) -> CareContext:
    """max_images=0 for providers that only take text."""
    plant = db.query(Plant).filter(Plant.id == plant_id).first()
    if not plant:
        raise ValueError("Plant not found")

    images = _load_images(plant, max_images) if max_images else []
    reference = plant_reference.lookup(db, plant.species)
    waterings = sorted(plant.waterings, key=lambda w: w.watered_at, reverse=True)[:10]
    fertilizings = sorted(plant.fertilizings, key=lambda f: f.fertilized_at, reverse=True)[:5]
    notes = sorted(plant.notes, key=lambda n: n.created_at, reverse=True)[:5]
    previous = max(plant.care_advice, key=lambda a: a.generated_at, default=None)

    prompt = PromptConfig.get_care_helper_prompt(
        today=_today(),
        name=plant.name,
        species=plant.species,
        is_outdoor=bool(plant.is_outdoor),
        reaches_rain=bool(plant.reaches_rain),
        watering_interval_days=plant.watering_interval_days,
        watering_amount=plant.watering_amount,
        waterings=[_watering_text(w) for w in waterings],
        fertilizings=[f.fertilized_at.strftime("%Y-%m-%d") for f in fertilizings],
        notes=[(n.created_at.strftime("%Y-%m-%d"), n.note_text) for n in notes],
        previous_advice=(previous.generated_at.strftime("%Y-%m-%d"), previous.advice_text) if previous else None,
        photo_dates=[image.taken for image in images],
        vision=bool(max_images),
        reference=reference,
        user_message=user_message,
        facts=care_facts(db, plant),
    )
    return CareContext(prompt, images, reference)

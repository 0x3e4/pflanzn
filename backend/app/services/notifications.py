"""Notifications through an Apprise API server (https://github.com/caronc/apprise-api).

Pflanzn never talks to Telegram, ntfy, Matrix, mail etc. itself: it posts a title and a
body to Apprise, which knows where to send them. Two ways to tell Apprise where:

- APPRISE_KEY: a configuration saved in Apprise under that key (its web UI or API);
  Pflanzn posts to /notify/{key}, optionally limited to APPRISE_TAG.
- APPRISE_URLS: the notification URLs themselves (comma or space separated); Pflanzn
  posts them along with every message to the stateless /notify/ endpoint.

What gets sent (each switchable in Manage → Notifications):

- reminders: a note with a "remind me" time, once it is due;
- the watering digest: once a day at a set time, the plants whose watering schedule
  says they are due (or overdue);
- weather warnings: frost or heat in the next 24 hours for a weather zone with outdoor
  plants, at most one of each per zone and day, not at night. Frost by default only at
  the start of a cold spell (notify_frost), so a winter doesn't send one every day.

Every message goes to the same place for the whole instance, so its language is one
setting too (notify_language; "auto" follows LOCALE).
"""
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo

import requests
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import WATERING_AMOUNTS, Plant, PlantFertilizing, PlantNote, PlantWatering
from app.services import app_settings
from app.utils.time import utcnow

logger = logging.getLogger(__name__)

LOCAL_TZ = ZoneInfo(settings.TZ or "UTC")
TIMEOUT_SECONDS = 15
# A reminder older than this when the loop first sees it (notifications were off, the
# backend was down) is not sent any more: a week-old "repot the fern" is noise.
REMINDER_GRACE = timedelta(days=2)
_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


# Every text a notification is made of, per language. {placeholders} are filled in by _t().
TEXTS: dict[str, dict[str, str]] = {
    "en": {
        "reminder_title": "Reminder: {name}",
        "digest_title_one": "1 plant needs water",
        "digest_title_many": "{count} plants need water",
        "due_today": "today",
        "overdue_one": "1 day overdue",
        "overdue_many": "{days} days overdue",
        "fertilizer_title_one": "1 plant needs fertilizer",
        "fertilizer_title_many": "{count} plants need fertilizer",
        "fertilizer_due": "Fertilizer due: {names}",
        "amount_little": "a little water",
        "amount_moderate": "moderate water",
        "amount_plenty": "plenty of water",
        "frost_headline": "Frost ahead: down to {temp}",
        "heat_headline": "Heat ahead: up to {temp}",
        "warning_title": "{headline} in {where}",
        "your_zone": "your weather zone",
        "outdoor_plants": "Outdoor plants there: {names}.",
        "and_more": "{names} and {count} more",
        "frost_advice": "Bring tender plants in, or cover them and keep their pots off the cold ground.",
        "heat_advice": "Water early in the morning and give pots shade: they dry out within a day.",
        "frost_spell": "Until it has been frost-free for {days} days, no more frost warnings for this zone.",
        "test_title": "Pflanzn test",
        "test_body": "Notifications work. No plant needs water right now.",
        "test_prefix": "Test: {title}",
    },
    "de": {
        "reminder_title": "Erinnerung: {name}",
        "digest_title_one": "1 Pflanze braucht Wasser",
        "digest_title_many": "{count} Pflanzen brauchen Wasser",
        "due_today": "heute",
        "overdue_one": "1 Tag überfällig",
        "overdue_many": "{days} Tage überfällig",
        "fertilizer_title_one": "1 Pflanze braucht Dünger",
        "fertilizer_title_many": "{count} Pflanzen brauchen Dünger",
        "fertilizer_due": "Dünger fällig: {names}",
        "amount_little": "wenig Wasser",
        "amount_moderate": "mäßig Wasser",
        "amount_plenty": "viel Wasser",
        "frost_headline": "Frost in Sicht: bis {temp}",
        "heat_headline": "Hitze in Sicht: bis {temp}",
        "warning_title": "{headline} in {where}",
        "your_zone": "deiner Wetterzone",
        "outdoor_plants": "Pflanzen im Freien dort: {names}.",
        "and_more": "{names} und {count} weitere",
        "frost_advice": "Empfindliche Pflanzen hereinholen oder abdecken und die Töpfe vom kalten Boden heben.",
        "heat_advice": "Früh am Morgen gießen und Töpfen Schatten geben: Sie trocknen an einem Tag aus.",
        "frost_spell": "Bis es {days} Tage frostfrei war, kommt für diese Zone keine weitere Frostwarnung.",
        "test_title": "Pflanzn-Test",
        "test_body": "Benachrichtigungen funktionieren. Gerade braucht keine Pflanze Wasser.",
        "test_prefix": "Test: {title}",
    },
}


def language(db: Session) -> str:
    """The notification language: the setting, or with "auto" the language of LOCALE."""
    chosen = app_settings.get_setting(db, "notify_language")
    if chosen in TEXTS:
        return chosen
    from_locale = (settings.LOCALE or "en").split("-")[0].split("_")[0].lower()
    return from_locale if from_locale in TEXTS else "en"


def _t(lang: str, key: str, **values) -> str:
    text = TEXTS.get(lang, TEXTS["en"]).get(key) or TEXTS["en"][key]
    return text.format(**values)


class NotificationError(Exception):
    """Apprise could not be reached or refused the message. The text never contains
    the notification URLs: they carry tokens."""


def configured() -> bool:
    return bool(settings.APPRISE_URL and (settings.APPRISE_KEY or settings.APPRISE_URLS))


def target_summary() -> dict:
    """What the admin page shows: where messages go, without any token."""
    return {
        "configured": configured(),
        "server": settings.APPRISE_URL or None,
        "mode": "key" if settings.APPRISE_KEY else ("urls" if settings.APPRISE_URLS else None),
        "key": settings.APPRISE_KEY or None,
        "tag": settings.APPRISE_TAG or None,
        # The URLs themselves stay secret; their schemes say enough ("tgram, ntfy").
        "services": sorted({u.split("://", 1)[0] for u in _urls() if "://" in u}),
    }


def _urls() -> list[str]:
    return [u for u in re.split(r"[\s,]+", settings.APPRISE_URLS or "") if u]


def send(title: str, body: str, notify_type: str = "info") -> None:
    """Posts one message to Apprise. Raises NotificationError when it didn't go out."""
    if not configured():
        raise NotificationError("Notifications are not set up (APPRISE_URL and APPRISE_KEY or APPRISE_URLS)")
    base = settings.APPRISE_URL.rstrip("/")
    payload: dict = {"title": title, "body": body, "type": notify_type, "format": "text"}
    if settings.APPRISE_KEY:
        url = f"{base}/notify/{requests.utils.quote(settings.APPRISE_KEY, safe='')}"
        if settings.APPRISE_TAG:
            payload["tag"] = settings.APPRISE_TAG
    else:
        url = f"{base}/notify/"
        payload["urls"] = ",".join(_urls())
    try:
        response = requests.post(url, json=payload, timeout=TIMEOUT_SECONDS)
    except requests.RequestException as e:
        raise NotificationError(f"Apprise could not be reached ({type(e).__name__})") from None
    if not response.ok:
        raise NotificationError(f"Apprise answered HTTP {response.status_code}")


def _active():
    """Not archived (the column is nullable on old rows)."""
    return (Plant.is_archived == False) | (Plant.is_archived.is_(None))  # noqa: E712


def _plant_link(plant_id: int) -> str:
    base = settings.public_base_url
    return f"{base}/plant/{plant_id}" if base else ""


def send_due_reminders(db: Session, now: Optional[datetime] = None) -> int:
    """Sends every reminder that is due and not sent yet; returns how many went out."""
    now = now or utcnow()
    due = (
        db.query(PlantNote)
        .join(Plant, Plant.id == PlantNote.plant_id)
        .filter(
            PlantNote.remind_at.isnot(None),
            PlantNote.reminded_at.is_(None),
            PlantNote.remind_at <= now,
            PlantNote.remind_at >= now - REMINDER_GRACE,
            _active(),
        )
        .order_by(PlantNote.remind_at)
        .limit(50)
        .all()
    )
    sent = 0
    lang = language(db) if due else "en"
    for note in due:
        # Claim it first, so a second worker (or the next tick while this one is slow)
        # doesn't send it again.
        claimed = (
            db.query(PlantNote)
            .filter(PlantNote.id == note.id, PlantNote.reminded_at.is_(None))
            .update({PlantNote.reminded_at: now}, synchronize_session=False)
        )
        db.commit()
        if not claimed:
            continue
        link = _plant_link(note.plant_id)
        body = note.note_text.strip() + (f"\n\n{link}" if link else "")
        try:
            send(_t(lang, "reminder_title", name=note.plant.name), body)
            sent += 1
        except NotificationError as e:
            logger.warning(f"Reminder {note.id} not sent: {e}")
            # Try again on the next tick.
            db.query(PlantNote).filter(PlantNote.id == note.id).update(
                {PlantNote.reminded_at: None}, synchronize_session=False
            )
            db.commit()
    return sent


def plants_due_for_water(db: Session) -> list[tuple[Plant, int]]:
    """(plant, days overdue) for every active plant whose schedule says water today or
    earlier, most overdue first. Same rule as the app and the MCP tools."""
    from sqlalchemy import func

    from app.services import care_schedule

    season = care_schedule.Season.now(db)
    last_watered = dict(
        db.query(PlantWatering.plant_id, func.max(PlantWatering.watered_at))
        .group_by(PlantWatering.plant_id)
        .all()
    )
    plants = (
        db.query(Plant)
        .filter(_active(), or_(Plant.watering_interval_days.isnot(None), Plant.sensor_id.isnot(None)))
        .all()
    )
    due = []
    for plant in plants:
        days_until, needs_water = care_schedule.plant_watering_due(plant, last_watered.get(plant.id), season)
        if needs_water:
            due.append((plant, -(days_until or 0)))
    due.sort(key=lambda item: (-item[1], item[0].name.lower()))
    return due


def plants_due_for_fertilizer(db: Session) -> list[Plant]:
    """Every active plant whose fertilizing schedule says today or earlier (none in winter,
    unless the plant is fertilized all year), by name."""
    from sqlalchemy import func

    from app.services import care_schedule

    season = care_schedule.Season.now(db)
    last = dict(
        db.query(PlantFertilizing.plant_id, func.max(PlantFertilizing.fertilized_at))
        .group_by(PlantFertilizing.plant_id)
        .all()
    )
    plants = db.query(Plant).filter(_active(), Plant.fertilizing_interval_days.isnot(None)).all()
    due = [p for p in plants if care_schedule.plant_fertilizing_due(p, last.get(p.id), season)[1]]
    return sorted(due, key=lambda p: p.name.lower())


# Up to this many plants, the digest links each one (a tap opens its page); a longer list
# only gets the link to the whole list, so the message stays short.
DIGEST_LINKS_MAX = 10


def watering_digest_text(due: list[tuple[Plant, int]], lang: str = "en",
                         fertilize: Optional[list[Plant]] = None) -> tuple[str, str]:
    count = len(due)
    fertilize = fertilize or []
    if count:
        title = _t(lang, "digest_title_one") if count == 1 else _t(lang, "digest_title_many", count=count)
    else:
        title = (_t(lang, "fertilizer_title_one") if len(fertilize) == 1
                 else _t(lang, "fertilizer_title_many", count=len(fertilize)))
    base = settings.public_base_url
    link_each = bool(base) and count <= DIGEST_LINKS_MAX
    lines = []
    for plant, overdue in due:
        if overdue <= 0:
            when = _t(lang, "due_today")
        else:
            when = _t(lang, "overdue_one") if overdue == 1 else _t(lang, "overdue_many", days=overdue)
        amount = _t(lang, f"amount_{plant.watering_amount}") if plant.watering_amount in WATERING_AMOUNTS else None
        lines.append(f"• {plant.name} ({when}{f', {amount}' if amount else ''})")
        if link_each:
            lines.append(f"  {_plant_link(plant.id)}")
    if fertilize:
        lines.append(("\n" if lines else "") + _t(lang, "fertilizer_due", names=", ".join(p.name for p in fertilize)))
    if base and count:
        lines.append(f"\n{base}/plants?needs_water=1")
    return title, "\n".join(lines)


def _digest_due_now(db: Session, now_local: datetime) -> bool:
    if not app_settings.get_setting(db, "notify_watering"):
        return False
    at = app_settings.get_setting(db, "notify_watering_time")
    if not _TIME.match(at or ""):
        at = "08:00"
    hour, minute = (int(x) for x in at.split(":"))
    return (now_local.hour, now_local.minute) >= (hour, minute)


def send_watering_digest(db: Session, now: Optional[datetime] = None) -> bool:
    """Once a day after the set time: the plants that need water. True when sent."""
    from app.core.security import redis_client

    now_local = (now or datetime.now(timezone.utc)).astimezone(LOCAL_TZ)
    if not _digest_due_now(db, now_local):
        return False
    # One digest per local day, also with several workers: whoever sets the key sends.
    key = f"pflanzn:notify:watering:{now_local.date().isoformat()}"
    try:
        if not redis_client.set(key, "1", nx=True, ex=3 * 24 * 3600):
            return False
    except Exception as e:  # Redis down: skip rather than send every minute
        logger.warning(f"Watering digest skipped, Redis unavailable ({type(e).__name__})")
        return False
    due = plants_due_for_water(db)
    fertilize = plants_due_for_fertilizer(db)
    if not due and not fertilize:
        return False
    title, body = watering_digest_text(due, language(db), fertilize)
    try:
        send(title, body)
        return True
    except NotificationError as e:
        logger.warning(f"Watering digest not sent: {e}")
        try:
            redis_client.delete(key)  # try again on the next tick
        except Exception:
            pass
        return False


# Frost from 0 °C down, heat from 30 °C up (forecast for the next 24 hours).
FROST_C = 0.0
HEAT_C = 30.0
# Warnings wait for the morning: the forecast looks 24 hours ahead, so nothing is missed.
WARNING_HOURS = range(7, 22)


def _temp(celsius: float) -> str:
    """Both units, e.g. "−3 °C (27 °F)": the unit is a setting in each reader's app."""
    # round() to int: -0.4 becomes 0, not "-0"
    return f"{round(celsius)} °C ({round(celsius * 9 / 5 + 32)} °F)".replace("-", "−")


def weather_warnings(log, lang: str = "en") -> list[tuple[str, str]]:
    """(kind, headline) for what a weather log's 24-hour forecast warns about."""
    warnings = []
    if log.forecast_min_c is not None and log.forecast_min_c <= FROST_C:
        warnings.append(("frost", _t(lang, "frost_headline", temp=_temp(log.forecast_min_c))))
    if log.forecast_max_c is not None and log.forecast_max_c >= HEAT_C:
        warnings.append(("heat", _t(lang, "heat_headline", temp=_temp(log.forecast_max_c))))
    return warnings


# notify_frost = "spell": a cold spell lasts while frost keeps showing up in the forecast,
# and ends after this many days without. Only its first frosty day sends a warning, so a
# winter (or a mountain village) gets one message instead of one a day.
FROST_SPELL_GAP_DAYS = 3


def _frost_spell(redis_client, config_id: int) -> tuple[str, Optional[str]]:
    """(key, state) of a zone's cold spell: state None (no spell), "seen" or "warned".
    Seeing frost again keeps the spell going for another FROST_SPELL_GAP_DAYS."""
    key = f"pflanzn:notify:weather:{config_id}:frost-spell"
    state = redis_client.get(key)
    if isinstance(state, bytes):
        state = state.decode()
    redis_client.set(key, state or "seen", ex=FROST_SPELL_GAP_DAYS * 24 * 3600)
    return key, state


def send_weather_warnings(db: Session, config, log, now: Optional[datetime] = None) -> int:
    """Frost / heat warnings for one weather zone after a weather check; returns how
    many went out. Once per zone, kind and local day; only for zones with outdoor plants.
    Frost follows notify_frost: only on the first day of a cold spell (default), every
    frosty day, or never."""
    if not configured() or not app_settings.get_setting(db, "notify_weather"):
        return 0
    now_local = (now or datetime.now(timezone.utc)).astimezone(LOCAL_TZ)
    if now_local.hour not in WARNING_HOURS:
        return 0
    lang = language(db)
    frost_mode = app_settings.get_setting(db, "notify_frost")
    warnings = [
        (kind, headline) for kind, headline in weather_warnings(log, lang)
        if not (kind == "frost" and frost_mode == "off")
    ]
    if not warnings:
        return 0

    from app.core.security import redis_client
    from app.services.weather_service import _zone_plants

    plants = _zone_plants(db, config)
    if not plants:
        return 0
    names = ", ".join(p.name for p in plants[:15])
    if len(plants) > 15:
        names = _t(lang, "and_more", names=names, count=len(plants) - 15)
    where = config.city_name or _t(lang, "your_zone")
    sent = 0
    for kind, headline in warnings:
        key = f"pflanzn:notify:weather:{config.id}:{kind}:{now_local.date().isoformat()}"
        spell_key = None
        try:
            if kind == "frost" and frost_mode != "daily":
                spell_key, spell = _frost_spell(redis_client, config.id)
                if spell == "warned":
                    continue  # the spell's warning went out already
            if not redis_client.set(key, "1", nx=True, ex=3 * 24 * 3600):
                continue
        except Exception as e:  # Redis down: skip rather than repeat every check
            logger.warning(f"Weather warning skipped, Redis unavailable ({type(e).__name__})")
            return sent
        body = f"{_t(lang, 'outdoor_plants', names=names)}\n{_t(lang, f'{kind}_advice')}"
        if spell_key:
            body += f"\n{_t(lang, 'frost_spell', days=FROST_SPELL_GAP_DAYS)}"
        base = settings.public_base_url
        if base:
            body += f"\n\n{base}/plants"
        try:
            send(_t(lang, "warning_title", headline=headline, where=where), body, notify_type="warning")
            sent += 1
            if spell_key:
                try:
                    redis_client.set(spell_key, "warned", ex=FROST_SPELL_GAP_DAYS * 24 * 3600)
                except Exception:
                    pass
        except NotificationError as e:
            logger.warning(f"Weather warning not sent: {e}")
            try:
                redis_client.delete(key)  # try again on the next check
            except Exception:
                pass
    return sent


def run_once(db: Session) -> None:
    """One tick of the notification loop."""
    if not configured():
        return
    if app_settings.get_setting(db, "notify_reminders"):
        send_due_reminders(db)
    send_watering_digest(db)

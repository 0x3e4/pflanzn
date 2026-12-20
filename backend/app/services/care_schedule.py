"""When a plant needs water or fertilizer.

One place for the rules the app, the MCP tools and the notifications share (the
frontend mirrors them in frontend/src/services/wateringSchedule.ts):

- Watering: every `watering_interval_days` after the last watering, in winter every
  `winter_watering_interval_days` instead when the plant has one. "Still moist"
  (`watering_snoozed_until`) moves the due date to that day.
- Fertilizing: every `fertilizing_interval_days` after the last fertilizing; paused in
  winter unless `fertilize_in_winter`.
- Winter: the months between the instance settings winter_start_month and
  winter_end_month, both included (November to February by default; flip them for
  the southern hemisphere).
"""
from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from app.core.config import settings

LOCAL_TZ = ZoneInfo(settings.TZ or "UTC")
DEFAULT_WINTER = (11, 2)


def local_today() -> date:
    return datetime.now(LOCAL_TZ).date()


def is_winter(day: date, months: tuple[int, int] = DEFAULT_WINTER) -> bool:
    start, end = months
    if start <= end:
        return start <= day.month <= end
    return day.month >= start or day.month <= end  # wraps around the new year


def winter_months(db: Session) -> tuple[int, int]:
    from app.services import app_settings

    try:
        start = app_settings.get_setting(db, "winter_start_month")
        end = app_settings.get_setting(db, "winter_end_month")
    except Exception:  # a schedule never fails over a setting
        return DEFAULT_WINTER
    if not (isinstance(start, int) and 1 <= start <= 12 and isinstance(end, int) and 1 <= end <= 12):
        return DEFAULT_WINTER
    return start, end


@dataclass(frozen=True)
class Season:
    today: date
    winter: bool

    @classmethod
    def now(cls, db: Optional[Session] = None, today: Optional[date] = None) -> "Season":
        today = today or local_today()
        months = winter_months(db) if db is not None else DEFAULT_WINTER
        return cls(today=today, winter=is_winter(today, months))


def watering_interval(plant, winter: bool) -> Optional[int]:
    """The interval that applies now: the winter one in winter, when the plant has one."""
    if winter and getattr(plant, "winter_watering_interval_days", None):
        return plant.winter_watering_interval_days
    return plant.watering_interval_days


def _local_day(moment: datetime) -> date:
    return moment.replace(tzinfo=timezone.utc).astimezone(LOCAL_TZ).date()


def watering_due_days(interval_days: Optional[int], last_watered: Optional[datetime],
                      today: Optional[date] = None,
                      snoozed_until: Optional[date] = None) -> tuple[Optional[int], bool]:
    """(days until the next watering is due, needs water now) in local calendar days.

    Plants without an interval are never due. A plant with an interval that was
    never watered is due today. A snooze ("soil still moist") moves the due day to
    the snooze day, if that is later.
    """
    if not interval_days:
        return None, False
    today = today or local_today()
    days_until = 0 if not last_watered else interval_days - (today - _local_day(last_watered)).days
    if snoozed_until and snoozed_until > today:
        days_until = max(days_until, (snoozed_until - today).days)
    return days_until, days_until <= 0


def plant_watering_due(plant, last_watered: Optional[datetime], season: Season) -> tuple[Optional[int], bool]:
    snoozed = getattr(plant, "watering_snoozed_until", None)
    # A watering after the snooze was set makes the snooze moot; it is cleared on watering anyway.
    return watering_due_days(watering_interval(plant, season.winter), last_watered, season.today, snoozed)


def plant_fertilizing_due(plant, last_fertilized: Optional[datetime],
                          season: Season) -> tuple[Optional[int], bool, bool]:
    """(days until due, needs fertilizer now, paused for the winter).

    Without an interval: (None, False, False). In winter, unless the plant is fertilized
    all year, it is paused: never due, days_until None.
    """
    interval = getattr(plant, "fertilizing_interval_days", None)
    if not interval:
        return None, False, False
    if season.winter and not getattr(plant, "fertilize_in_winter", False):
        return None, False, True
    if not last_fertilized:
        return 0, True, False
    days_until = interval - (season.today - _local_day(last_fertilized)).days
    return days_until, days_until <= 0, False

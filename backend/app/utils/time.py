from datetime import datetime, timezone


def utcnow() -> datetime:
    """The current time as naive UTC, the way the database columns store it.
    Stands in for datetime.utcnow, which Python deprecates."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def as_naive_utc(value: datetime) -> datetime:
    """A datetime as the naive UTC the database stores; naive input is taken as UTC already."""
    if value.tzinfo is not None:
        value = value.astimezone(timezone.utc).replace(tzinfo=None)
    return value

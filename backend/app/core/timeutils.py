from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def utcnow() -> datetime:
    """Naive UTC timestamp used consistently across SQLite and PostgreSQL."""
    return datetime.now(UTC).replace(tzinfo=None)


def get_tz(tz_name: str | None) -> ZoneInfo:
    try:
        return ZoneInfo(tz_name or "America/Sao_Paulo")
    except ZoneInfoNotFoundError:
        return ZoneInfo("UTC")


def local_to_utc_naive(day: date, clock: time, tz_name: str | None) -> datetime:
    local = datetime.combine(day, clock, tzinfo=get_tz(tz_name))
    return local.astimezone(UTC).replace(tzinfo=None)


def utc_naive_to_local(value: datetime, tz_name: str | None) -> datetime:
    aware = value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
    return aware.astimezone(get_tz(tz_name))


def local_date_bounds_utc(day: date, tz_name: str | None) -> tuple[datetime, datetime]:
    start = local_to_utc_naive(day, time(0, 0), tz_name)
    end = start + timedelta(days=1)
    return start, end


def period_bounds_utc(day_from: date, day_to: date, tz_name: str | None) -> tuple[datetime, datetime]:
    start = local_to_utc_naive(day_from, time(0, 0), tz_name)
    end = local_to_utc_naive(day_to + timedelta(days=1), time(0, 0), tz_name)
    return start, end


def week_bounds(day: date) -> tuple[date, date]:
    start = day - timedelta(days=day.weekday())
    return start, start + timedelta(days=6)


def month_bounds(day: date) -> tuple[date, date]:
    start = day.replace(day=1)
    next_month = (start.replace(day=28) + timedelta(days=4)).replace(day=1)
    return start, next_month - timedelta(days=1)


def parse_hhmm(value: str) -> time:
    hour, minute = value.split(":")
    return time(int(hour), int(minute))


def minutes_from_midnight(value: time) -> int:
    return value.hour * 60 + value.minute

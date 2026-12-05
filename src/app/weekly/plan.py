"""The practice plan a Weekly Report suggests for the coming week (rules only, no LLM).

How many: last week's sessions + 1, kept between plan_min_sessions and plan_max_sessions.
When: the weekdays the user practises most, at the hour they practise most (plan_default_hour
when there is no habit yet), skipping days that already have a practice event.
What: 5-minute sessions while Fluency and pacing or Clarity and intonation is the weak part,
otherwise the user's usual length. The plan is only a suggestion: the web app creates the
practice events (POST /api/schedule/events) only when the user presses Add to Schedule.
"""

from collections import Counter
from collections.abc import Sequence
from datetime import date, timedelta
from statistics import median
from typing import Any
from zoneinfo import ZoneInfo

from src.app.constants import CONSTANTS
from src.app.db.models import SessionStatsRow
from src.app.schedule import rules

LENGTHS_MIN = (5, 10, 15, 20)  # the Length choices of the Practice Event Modal
SHORT_FOR = frozenset({"fluency", "pronunciation"})
PLAN_NOTE = "From your weekly report"


def _cfg() -> dict[str, Any]:
    return CONSTANTS["weekly_report"]


def session_count(last_week_sessions: int) -> int:
    cfg = _cfg()
    return max(cfg["plan_min_sessions"], min(cfg["plan_max_sessions"], last_week_sessions + 1))


def usual_hour(sessions: Sequence[SessionStatsRow], zone: ZoneInfo) -> int:
    """The local hour with the most sessions (ties: the earlier hour)."""
    hours = Counter(s.created_at.astimezone(zone).hour for s in sessions)
    if not hours:
        return _cfg()["plan_default_hour"]
    return min(hours.items(), key=lambda item: (-item[1], item[0]))[0]


def usual_length(sessions: Sequence[SessionStatsRow], weakest: dict | None) -> int:
    if weakest is not None and weakest["component"] in SHORT_FOR:
        return LENGTHS_MIN[0]
    durations = [s.audio_duration_s for s in sessions if s.audio_duration_s]
    if not durations:
        return 10
    minutes = median(durations) / 60
    return min(LENGTHS_MIN, key=lambda length: (abs(length - minutes), length))


def _spread(ranked: list[int], count: int) -> list[int]:
    """Pick `count` days from `ranked` (best first), avoiding two days in a row when it can."""
    picked: list[int] = []
    for day in ranked:
        if len(picked) == count:
            break
        if all(abs(day - other) > 1 for other in picked):
            picked.append(day)
    for day in ranked:  # not enough far-apart days: take the next best ones
        if len(picked) == count:
            break
        if day not in picked:
            picked.append(day)
    return sorted(picked)


def suggest_plan(
    sessions: Sequence[SessionStatsRow],
    events: Sequence[Any],
    week_start: date,
    timezone: str,
    last_week_sessions: int,
    weakest: dict | None,
    plan_start: date | None = None,
    note: str = PLAN_NOTE,
) -> dict[str, Any]:
    """The plan for the 7 days from plan_start: by default the week after the reported one
    (`week_start` is the reported Monday). Monthly and Overview Reports pass the day after the
    month. `last_week_sessions`: sessions in the last 7 days of the reported period."""
    zone = ZoneInfo(timezone)
    first_day = plan_start or week_start + timedelta(days=7)
    last_day = first_day + timedelta(days=6)
    busy = {occ["day"] for occ in rules.expand_occurrences(list(events), first_day, last_day)}
    habit = Counter(s.created_at.astimezone(zone).isoweekday() for s in sessions)
    # d: 1 for first_day ... 7 for last_day; the habit is counted per weekday
    free = [d for d in range(1, 8) if first_day + timedelta(days=d - 1) not in busy]

    def weekday(d: int) -> int:
        return (first_day + timedelta(days=d - 1)).isoweekday()

    ranked = sorted(free, key=lambda d: (-habit[weekday(d)], d))
    count = session_count(last_week_sessions)
    hour = usual_hour(sessions, zone)
    length = usual_length(sessions, weakest)
    items = [
        {
            "date": (first_day + timedelta(days=day - 1)).isoformat(),
            "time": f"{hour:02d}:00",
            "duration_min": length,
            "category": "any",
            "note": note,
        }
        for day in _spread(ranked, count)
    ]
    return {
        "week_start": first_day.isoformat(),
        "timezone": timezone,
        "sessions": count,
        "busy_days": len(busy),
        "items": items,
    }

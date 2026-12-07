"""Pick the sessions of a Weekly Report and compute the numbers of every report (no LLM here).

The Monthly and Overview Reports (period.py) use compute_stats too, with their own sessions.

"Last week" is Monday 00:00 to Sunday 24:00 in the user's time zone. With at least
min_sessions_last_week scored sessions in it, the report uses all of them (basis "last_week").
With fewer, it uses up to max_recent_sessions of the newest sessions before the end of that week
(basis "recent_sessions"). With none at all, there is no report (basis "none").
"""

import re
from collections import Counter
from collections.abc import Sequence
from datetime import date, datetime, time, timedelta
from typing import Any, Literal
from zoneinfo import ZoneInfo

from src.app.constants import CONSTANTS
from src.app.db.models import SessionStatsRow, read_session_metric
from src.app.schedule import rules

Basis = Literal["last_week", "recent_sessions", "month", "all", "none"]

# Same names as the Report and the Coach Note
COMPONENTS: dict[str, str] = {
    "accuracy": "Accuracy",
    "fluency": "Fluency and pacing",
    "pronunciation": "Clarity and intonation",
    "semantic": "Meaning match",
}
MISTAKE_STATUSES = frozenset({"sub", "near_miss", "del"})
# An increase counts as "improved most" from this many points
MIN_IMPROVEMENT = 1.0
_WORD = re.compile(r"[a-z]+(?:'[a-z]+)?")


def _cfg() -> dict[str, Any]:
    return CONSTANTS["weekly_report"]


def week_bounds(week_start: date, timezone: str) -> tuple[datetime, datetime]:
    """UTC start and end of the local week that starts on week_start (Monday 00:00 to 00:00)."""
    zone = ZoneInfo(timezone)
    start = datetime.combine(week_start, time(0, 0), tzinfo=zone)
    end = datetime.combine(week_start + timedelta(days=7), time(0, 0), tzinfo=zone)
    return start, end


def pick_sessions(
    sessions: Sequence[SessionStatsRow], week_start_at: datetime
) -> tuple[Basis, list[SessionStatsRow]]:
    """The basis and the sessions used, oldest first. `sessions`: newest first, all before the
    end of the week (SessionRepo.list_scored_before)."""
    cfg = _cfg()
    last_week = [s for s in sessions if s.created_at >= week_start_at]
    if len(last_week) >= cfg["min_sessions_last_week"]:
        return "last_week", list(reversed(last_week))
    if not sessions:
        return "none", []
    return "recent_sessions", list(reversed(sessions[: cfg["max_recent_sessions"]]))


def _round(value: float | None) -> float | None:
    return None if value is None else round(value, 1)


def _average(values: Sequence[float | None]) -> float | None:
    numbers = [v for v in values if isinstance(v, int | float) and not isinstance(v, bool)]
    return _round(sum(numbers) / len(numbers)) if numbers else None


def missed_words(session: SessionStatsRow) -> list[str]:
    """Script words read wrongly, almost right or skipped in one session, lower case."""
    if session.is_compact:
        items = [m for m in session.mistakes or [] if m.get("type") == "alignment"]
    else:
        items = session.result.get("alignment") or []
    words = []
    for item in items:
        if not isinstance(item, dict) or item.get("status") not in MISTAKE_STATUSES:
            continue
        match = _WORD.search(str(item.get("ref_word") or "").lower())
        if match:
            words.append(match.group(0))
    return words


def top_mistake_words(sessions: Sequence[SessionStatsRow], limit: int) -> list[dict[str, Any]]:
    """The words missed most often, most first (ties: alphabetical)."""
    counts = Counter(word for s in sessions for word in missed_words(s))
    ranked = sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    return [{"word": word, "count": count} for word, count in ranked[:limit]]


def schedule_counts(
    events: Sequence[Any],
    checkins: dict[str, dict],
    first_day: date,
    last_day: date,
    now: datetime,
) -> dict[str, int]:
    """Planned sessions of the week that were done or missed (Schedule rules, ADR-016).

    `checkins` maps "<event id>@<day>" to {"checkin_at", "done_at"}."""
    done = missed = 0
    for occ in rules.expand_occurrences(list(events), first_day, last_day):
        status = rules.occurrence_status(occ, checkins.get(occ["key"]), now)
        done += status == "done"
        missed += status == "missed"
    return {"done": done, "missed": missed}


def _scores(sessions: Sequence[SessionStatsRow]) -> dict[str, float | None]:
    scores = {"overall": _average([s.overall for s in sessions])}
    for key in COMPONENTS:
        scores[key] = _average([(s.components or {}).get(key) for s in sessions])
    return scores


def _best(scores: dict, change: dict) -> dict[str, Any] | None:
    improved = [(change[k], k) for k in COMPONENTS if (change.get(k) or 0) >= MIN_IMPROVEMENT]
    if improved:
        value, key = max(improved)
        return {"component": key, "reason": "improved", "score": scores[key], "change": value}
    present = [(scores[k], k) for k in COMPONENTS if scores[k] is not None]
    if not present:
        return None
    value, key = max(present)
    return {"component": key, "reason": "highest", "score": value, "change": change.get(key)}


def _weakest(scores: dict, best: dict | None) -> dict[str, Any] | None:
    good = _cfg()["part_good_min"]
    low = [
        (scores[k], k)
        for k in COMPONENTS
        if scores[k] is not None and scores[k] < good and (best is None or k != best["component"])
    ]
    if not low:
        return None
    value, key = min(low)
    return {"component": key, "score": value}


def daily_trend(sessions: Sequence[SessionStatsRow], zone: ZoneInfo) -> list[dict[str, Any]]:
    """Trend Chart: one point per local day with sessions, oldest first, with the average of
    overall and of each component that day."""
    by_day: dict[date, list[SessionStatsRow]] = {}
    for s in sessions:
        by_day.setdefault(s.created_at.astimezone(zone).date(), []).append(s)
    return [
        {"day": day.isoformat(), "sessions": len(group), **_scores(group)}
        for day, group in sorted(by_day.items())
    ]


def _wpm(sessions: Sequence[SessionStatsRow]) -> dict[str, Any]:
    cfg = _cfg()
    average = _average([read_session_metric(s.result, "wpm") for s in sessions])
    state = (
        None
        if average is None
        else "slow"
        if average < cfg["wpm_low"]
        else "fast"
        if average > cfg["wpm_high"]
        else "ok"
    )
    return {"average": average, "low": cfg["wpm_low"], "high": cfg["wpm_high"], "state": state}


def practice_options(stats: dict[str, Any]) -> list[dict[str, str]]:
    """What to practise next, most useful first, at most max_practice_next. Each option has the
    id the LLM may write about and the Nav Chip action of its button (help_actions.js)."""
    options = []
    if stats["mistake_words"]:
        options.append({"id": "missed_words", "action": "open_latest_report"})
    state = stats["wpm"]["state"]
    if state == "fast":
        options.append({"id": "slow_down", "action": "open_practice"})
    elif state == "slow":
        options.append({"id": "speed_up", "action": "open_practice"})
    weakest = stats["weakest"]
    if weakest is not None:
        options.append({"id": f"practice_{weakest['component']}", "action": "open_practice"})
    if stats["basis"] == "recent_sessions" or stats["schedule"]["missed"] > 0:
        options.append({"id": "plan_week", "action": "open_schedule"})
    if not options:
        options.append({"id": "keep_going", "action": "open_practice"})
    return options[: _cfg()["max_practice_next"]]


def _num(value: float | int | None) -> str:
    return "" if value is None else f"{value:.1f}".rstrip("0").rstrip(".")


def practice_keys(stats: dict[str, Any]) -> list[dict[str, Any]]:
    """Practice next as short keys, the same as the Report Card (report_model.js practiceKeys):
    {"id", "label", "words": [...]} for missed words, else {"id", "label", "value"}."""
    keys: list[dict[str, Any]] = []
    wpm, schedule = stats.get("wpm") or {}, stats.get("schedule") or {}
    for option in stats.get("practice_next") or []:
        key = option["id"]
        if key == "missed_words":
            words = [w["word"] for w in stats.get("mistake_words") or []]
            keys.append({"id": key, "label": "Words missed", "words": words})
        elif key in ("slow_down", "speed_up"):
            target = wpm.get("high") if key == "slow_down" else wpm.get("low")
            label = "Slow down" if key == "slow_down" else "Push pace"
            value = f"{_num(wpm.get('average'))} → {target} wpm"
            keys.append({"id": key, "label": label, "value": value})
        elif key.startswith("practice_"):
            part = key.removeprefix("practice_")
            score = (stats.get("scores") or {}).get(part)
            value = f"{_num(score)} → {_cfg()['part_good_min']}" if score is not None else ""
            keys.append({"id": key, "label": COMPONENTS.get(part, part), "value": value})
        elif key == "plan_week":
            planned = schedule.get("done", 0) + schedule.get("missed", 0)
            value = f"{schedule.get('done', 0)} of {planned} kept" if planned else ""
            keys.append({"id": key, "label": "Plan your week", "value": value})
        else:
            keys.append({"id": key, "label": "Keep going", "value": ""})
    return keys


def compute_stats(
    basis: Basis,
    sessions: Sequence[SessionStatsRow],
    period_start: date,
    timezone: str,
    previous: dict[str, Any] | None,
    schedule: dict[str, int],
    last_week_sessions: int,
    period_end: date | None = None,
) -> dict[str, Any]:
    """Every number of the report. `sessions` are the ones picked, oldest first; `previous` is the
    stats of the user's last report of the same kind (for the arrows), or None. `period_end`:
    the last day of the period, period_start + 6 days (a week) when None."""
    zone = ZoneInfo(timezone)
    scores = _scores(sessions)
    before = (previous or {}).get("scores") or {}
    change = {
        key: _round(scores[key] - before[key])
        if scores[key] is not None and isinstance(before.get(key), int | float)
        else None
        for key in scores
    }
    best = _best(scores, change)
    days = [s.created_at.astimezone(zone).date() for s in sessions]
    minutes = sum(s.audio_duration_s or 0 for s in sessions) / 60
    topics = Counter(s.topic.strip() for s in sessions if s.topic and s.topic.strip())
    stats: dict[str, Any] = {
        "basis": basis,
        "period_start": period_start.isoformat(),
        "period_end": (period_end or period_start + timedelta(days=6)).isoformat(),
        "first_day": min(days).isoformat() if days else None,
        "last_day": max(days).isoformat() if days else None,
        "sessions": len(sessions),
        "last_week_sessions": last_week_sessions,
        "minutes": _round(minutes),
        "topics": [{"topic": t, "count": n} for t, n in topics.most_common(3)],
        "schedule": dict(schedule),
        "scores": scores,
        "change": change,
        "best": best,
        "weakest": _weakest(scores, best),
        "mistake_words": top_mistake_words(sessions, _cfg()["top_mistake_words"]),
        "wpm": _wpm(sessions),
        "trend": daily_trend(sessions, zone),
    }
    stats["practice_next"] = practice_options(stats)
    return stats

"""Build and store one user's Weekly Report (called by the cron route, ADR-023).

Reads the sessions from the user's shard (ADR-012), the Schedule and the previous report from the
core project, then stores the report once per (user, week): a second run for the same week
inserts nothing. A week without any session stores a basis "none" row, so the job does not look
at that user again for that week, and the web app shows the empty line instead.
"""

import logging
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from src.app.constants import CONSTANTS
from src.app.db.factory import Repos
from src.app.db.models import NewWeeklyReport, WeeklyCandidate, WeeklyReportRow
from src.app.weekly import narrative, plan, stats

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class BuildResult:
    row: WeeklyReportRow | None  # None: another run stored this week first
    is_empty: bool  # no session at all: nothing to show or send


def _cfg() -> dict[str, Any]:
    return CONSTANTS["weekly_report"]


def _checkins_by_key(rows) -> dict[str, dict]:
    return {
        f"{row.event_id}@{row.occ_day.isoformat()}": {
            "checkin_at": row.checkin_at,
            "done_at": row.done_at,
        }
        for row in rows
    }


def build_report(
    repos: Repos,
    candidate: WeeklyCandidate,
    now: datetime,
    settings: Any,
    write=narrative.write_narrative,
) -> BuildResult:
    """Compute, write and store the report of candidate.week_start. Raises StorageError."""
    cfg = _cfg()
    user_id, week_start, timezone = candidate.user_id, candidate.week_start, candidate.timezone
    start_at, end_at = stats.week_bounds(week_start, timezone)
    sessions = repos.sessions.list_scored_before(user_id, end_at, cfg["max_sessions_read"])
    basis, picked = stats.pick_sessions(sessions, start_at)
    if basis == "none":
        empty = NewWeeklyReport(
            week_start=week_start, timezone=timezone, basis="none", source="none"
        )
        return BuildResult(repos.weekly.insert_report(user_id, empty), True)

    last_week_count = sum(s.created_at >= start_at for s in sessions)
    week_end = week_start + timedelta(days=6)
    previous = repos.weekly.list_reports(user_id, week_start, 1)
    # Events up to the end of the coming week: the plan must avoid days already planned
    events = repos.schedule.list_events(user_id, week_start + timedelta(days=13))
    checkins = _checkins_by_key(repos.schedule.list_checkins(user_id, week_start, week_end))
    numbers = stats.compute_stats(
        basis,
        picked,
        week_start,
        timezone,
        previous[0].stats if previous else None,
        stats.schedule_counts(events, checkins, week_start, week_end, now),
        last_week_count,
    )
    text, source = write(numbers, settings)
    suggestion = plan.suggest_plan(
        picked, events, week_start, timezone, last_week_count, numbers["weakest"]
    )
    report = NewWeeklyReport(
        week_start=week_start,
        timezone=timezone,
        basis=basis,
        session_ids=[s.id for s in picked],
        stats=numbers,
        narrative=text,
        plan=suggestion,
        source=source,
    )
    row = repos.weekly.insert_report(user_id, report)
    if row is not None:
        keep_from = week_start - timedelta(days=7 * (cfg["keep_weeks"] - 1))
        repos.weekly.delete_before(user_id, keep_from)
    return BuildResult(row, False)


def report_json(row: WeeklyReportRow) -> dict[str, Any]:
    """What the web app reads (no session ids, no email state)."""
    return {
        "week_start": row.week_start.isoformat(),
        "week_end": (row.week_start + timedelta(days=6)).isoformat(),
        "timezone": row.timezone,
        "basis": row.basis,
        "stats": row.stats,
        "narrative": row.narrative,
        "plan": row.plan,
        "source": row.source,
        "created_at": row.created_at.isoformat(),
    }

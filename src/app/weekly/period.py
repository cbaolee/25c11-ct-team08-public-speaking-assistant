"""Build and store one user's Monthly Report and Overview Report (cron route, ADR-025).

Both run together, right after the user's local month ends:
- Monthly Report: the scored sessions of that month. A month without any session stores a basis
  "none" row, so the job does not look at that user again for that month.
- Overview Report: every scored session up to the end of that month (the newest
  max_sessions_read). Built only when there is a session newer than the one the previous Overview
  Report ended with, and stored in place of it (one row per user).
Numbers, text and plan use the same code as the Weekly Report (stats, narrative, plan).
"""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from src.app.constants import CONSTANTS
from src.app.db.factory import Repos
from src.app.db.models import MonthlyCandidate, NewPeriodReport, PeriodReportRow, SessionStatsRow
from src.app.weekly import narrative, plan, stats
from src.app.weekly.job import _checkins_by_key

PLAN_NOTE = {"monthly": "From your monthly report", "overview": "From your overview report"}


@dataclass(frozen=True)
class PeriodResult:
    monthly: PeriodReportRow | None  # None: another run stored this month first
    is_empty: bool  # the month has no session: no Monthly Report to show or send
    overview: PeriodReportRow | None  # None: no new session since the last Overview Report


def month_end(month_start: date) -> date:
    """Last day of the month that starts on month_start."""
    return (month_start.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)


def _at_midnight(day: date, timezone: str) -> datetime:
    return datetime.combine(day, time(0, 0), tzinfo=ZoneInfo(timezone))


def build_reports(
    repos: Repos,
    candidate: MonthlyCandidate,
    now: datetime,
    settings: Any,
    write=narrative.write_narrative,
) -> PeriodResult:
    """Compute, write and store the Monthly and Overview Report of candidate.month_start.
    Raises StorageError."""
    cfg = CONSTANTS["weekly_report"]
    user_id, timezone, first = candidate.user_id, candidate.timezone, candidate.month_start
    last = month_end(first)
    start_at = _at_midnight(first, timezone)
    end_at = _at_midnight(last + timedelta(days=1), timezone)
    sessions = repos.sessions.list_scored_before(user_id, end_at, cfg["max_sessions_read"])
    month = list(reversed([s for s in sessions if s.created_at >= start_at]))
    plan_start = last + timedelta(days=1)
    events = repos.schedule.list_events(user_id, plan_start + timedelta(days=6))

    def report(
        kind: str,
        basis: str,
        picked: list[SessionStatsRow],
        from_day: date,
        previous: dict | None,
    ) -> NewPeriodReport:
        checkins = _checkins_by_key(repos.schedule.list_checkins(user_id, from_day, last))
        recent = sum(s.created_at >= end_at - timedelta(days=7) for s in picked)
        numbers = stats.compute_stats(
            basis,
            picked,
            from_day,
            timezone,
            previous,
            stats.schedule_counts(events, checkins, from_day, last, now),
            recent,
            period_end=last,
        )
        text, source = write(numbers, settings)
        suggestion = plan.suggest_plan(
            picked,
            events,
            first,
            timezone,
            recent,
            numbers["weakest"],
            plan_start=plan_start,
            note=PLAN_NOTE[kind],
        )
        return NewPeriodReport(
            kind=kind,
            period_start=first,
            period_end=last,
            timezone=timezone,
            basis=basis,
            session_ids=[s.id for s in picked],
            stats=numbers,
            narrative=text,
            plan=suggestion,
            source=source,
        )

    # Monthly Report
    if month:
        before = repos.periods.list_monthly(user_id, first, 1)
        data = report("monthly", "month", month, first, before[0].stats if before else None)
    else:
        data = NewPeriodReport(
            kind="monthly",
            period_start=first,
            period_end=last,
            timezone=timezone,
            basis="none",
            source="none",
        )
    monthly = repos.periods.insert_monthly(user_id, data)
    if monthly is not None:
        keep_from = first
        for _ in range(CONSTANTS["monthly_report"]["keep_months"] - 1):
            keep_from = (keep_from - timedelta(days=1)).replace(day=1)
        repos.periods.delete_monthly_before(user_id, keep_from)

    # Overview Report: only after this run stored the month, and only with a new session
    overview = None
    if monthly is not None and sessions:
        old = repos.periods.get_overview(user_id)
        newest = sessions[0].created_at
        seen = old.stats.get("newest_session_at") if old else None
        if seen is None or newest > datetime.fromisoformat(seen):
            picked = list(reversed(sessions))
            from_day = picked[0].created_at.astimezone(ZoneInfo(timezone)).date()
            data = report("overview", "all", picked, from_day, old.stats if old else None)
            data.stats["newest_session_at"] = newest.isoformat()
            overview = repos.periods.replace_overview(user_id, data)
    return PeriodResult(monthly, monthly is not None and monthly.basis == "none", overview)


def report_json(row: PeriodReportRow) -> dict[str, Any]:
    """What the web app reads (no session ids, no email state)."""
    # an Overview Report starts on the day of the user's first session (in its stats)
    start = row.stats.get("period_start") if row.kind == "overview" else None
    return {
        "kind": row.kind,
        "period_start": start or row.period_start.isoformat(),
        "period_end": row.period_end.isoformat(),
        "timezone": row.timezone,
        "basis": row.basis,
        "stats": row.stats,
        "narrative": row.narrative,
        "plan": row.plan,
        "source": row.source,
        "created_at": row.created_at.isoformat(),
    }

"""Help Assistant: the latest Weekly Report as user data (context weekly_report, ADR-023)."""

from datetime import date
from uuid import uuid4

from src.app.db.factory import build_memory_repos
from src.app.db.models import NewWeeklyReport
from src.app.help import route

USER = uuid4()


def _report(repos, week_start: date, overall: float) -> None:
    repos.weekly.insert_report(
        USER,
        NewWeeklyReport(
            week_start=week_start,
            timezone="UTC",
            basis="last_week",
            session_ids=[uuid4()],
            stats={
                "sessions": 3,
                "minutes": 12.5,
                "scores": {"overall": overall},
                "change": {"overall": 2.25},
            },
            narrative={
                "summary": "Good week.",
                "went_well": "Accuracy.",
                "needs_work": "",
                "practice_next": [{"id": "keep_going", "text": "Practise again."}],
            },
            source="rule",
        ),
    )


def test_weekly_context_sends_only_the_latest_report():
    repos = build_memory_repos()
    _report(repos, date(2026, 11, 16), 70.0)
    _report(repos, date(2026, 11, 23), 76.66)
    data = route._user_data(repos, USER, "UTC", frozenset({"weekly_report"}))
    assert "newest_sessions_first" not in data
    weekly = data["weekly_report"]
    assert weekly["week"] == "2026-11-23 to 2026-11-29"
    assert weekly["average_scores"] == {"overall": 76.7}
    assert weekly["change_since_previous_report"] == {"overall": 2.2}
    assert weekly["practice_next"] == ["Practise again."]


def test_no_report_yet_is_said_plainly():
    data = route._user_data(
        build_memory_repos(), USER, "UTC", frozenset({"weekly_report", "latest_sessions"})
    )
    assert data["weekly_report"] is None
    assert data["newest_sessions_first"] == []

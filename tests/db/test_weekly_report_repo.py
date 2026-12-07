"""Weekly Report repositories and SQL (ADR-023, migration 0016).

The in-memory repository is tested for real; the Supabase repository with a fake client, to
check which queries it sends; the migration with static checks.
"""

import re
from datetime import UTC, date, datetime
from pathlib import Path
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from pydantic import ValidationError

from src.app.db.memory import MemoryProfileRepo, MemoryState, MemoryWeeklyReportRepo
from src.app.db.models import NewWeeklyReport, ProfileUpsert
from src.app.db.supabase_repo import SupabaseWeeklyReportRepo

DB = Path(__file__).resolve().parents[2] / "db"
USER_A = uuid4()
USER_B = uuid4()
MONDAY = date(2026, 11, 23)
# Monday 30 Nov 2026, 01:00 UTC: already Monday in Ho Chi Minh City (08:00), still Sunday in
# New York (20:00 on 29 Nov).
NOW = datetime(2026, 11, 30, 1, 0, tzinfo=UTC)


def _report(week_start: date = MONDAY, **changes) -> NewWeeklyReport:
    values = {
        "week_start": week_start,
        "timezone": "Asia/Ho_Chi_Minh",
        "basis": "last_week",
        "session_ids": [uuid4()],
        "stats": {"sessions": 1},
        "narrative": {"summary": "ok"},
        "plan": {"items": []},
        "source": "rule",
    }
    return NewWeeklyReport(**(values | changes))


def _empty(week_start: date = MONDAY) -> NewWeeklyReport:
    return NewWeeklyReport(
        week_start=week_start, timezone="Asia/Ho_Chi_Minh", basis="none", source="none"
    )


@pytest.fixture
def state() -> MemoryState:
    return MemoryState()


@pytest.fixture
def repo(state) -> MemoryWeeklyReportRepo:
    return MemoryWeeklyReportRepo(state, now=lambda: NOW)


def _profile(state: MemoryState, user_id, timezone: str | None = None) -> None:
    MemoryProfileRepo(state).upsert_profile(user_id, ProfileUpsert(target_accent="us"))
    if timezone is not None:
        MemoryProfileRepo(state).merge_preferences(user_id, {"timezone": timezone})


# ---------- model checks (same as the SQL checks in 0016) ----------


def test_week_start_must_be_a_monday():
    with pytest.raises(ValidationError):
        _report(week_start=date(2026, 11, 24))


@pytest.mark.parametrize(
    "changes",
    [
        {"basis": "none"},  # no-session row with sessions and an LLM source
        {"basis": "none", "source": "none"},  # still has a session id
        {"source": "none"},  # a real report must have a text source
    ],
)
def test_none_rows_have_no_sessions_and_no_source(changes):
    with pytest.raises(ValidationError):
        _report(**changes)


# ---------- memory repository ----------


def test_insert_once_per_user_and_week(repo):
    first = repo.insert_report(USER_A, _report())
    assert first is not None and first.user_id == USER_A and first.emailed_at is None
    assert repo.insert_report(USER_A, _report(source="cerebras")) is None
    assert repo.get_latest(USER_A).source == "rule"
    assert repo.insert_report(USER_B, _report()) is not None


def test_reads_skip_empty_weeks_and_other_users(repo):
    repo.insert_report(USER_A, _report(date(2026, 11, 9)))
    repo.insert_report(USER_A, _report(date(2026, 11, 16)))
    repo.insert_report(USER_A, _empty(MONDAY))
    repo.insert_report(USER_B, _report(date(2026, 11, 30)))

    assert repo.get_latest(USER_A).week_start == date(2026, 11, 16)
    assert repo.get_report(USER_A, MONDAY) is None
    assert repo.get_report(USER_A, date(2026, 11, 9)).week_start == date(2026, 11, 9)
    weeks = [r.week_start for r in repo.list_reports(USER_A, None, 10)]
    assert weeks == [date(2026, 11, 16), date(2026, 11, 9)]
    assert [r.week_start for r in repo.list_reports(USER_A, date(2026, 11, 16), 10)] == [
        date(2026, 11, 9)
    ]
    assert len(repo.list_reports(USER_A, None, 1)) == 1


def test_set_emailed_and_delete(repo):
    repo.insert_report(USER_A, _report(date(2026, 11, 9)))
    repo.insert_report(USER_A, _report(MONDAY))
    repo.insert_report(USER_B, _report(date(2026, 11, 9)))
    repo.set_emailed(USER_A, MONDAY, NOW)
    assert repo.get_latest(USER_A).emailed_at == NOW

    assert repo.delete_before(USER_A, MONDAY) == 1
    assert [r.week_start for r in repo.list_reports(USER_A, None, 10)] == [MONDAY]
    assert repo.get_latest(USER_B) is not None  # another user's rows stay
    assert repo.delete_user_reports(USER_A) == 1
    assert repo.get_latest(USER_A) is None


def test_candidates_follow_each_users_time_zone(state, repo):
    _profile(state, USER_A)  # no time zone: the default one
    _profile(state, USER_B, "America/New_York")
    found = {c.user_id: c for c in repo.list_candidates("Asia/Ho_Chi_Minh", 10)}
    # Ho Chi Minh City is in the week of 30 Nov: the last full week starts on 23 Nov
    assert found[USER_A].week_start == MONDAY
    assert found[USER_A].timezone == "Asia/Ho_Chi_Minh"
    # New York is still on Sunday 29 Nov: the last full week starts on 16 Nov
    assert found[USER_B].week_start == date(2026, 11, 16)

    repo.insert_report(USER_A, _empty(MONDAY))  # an empty week also counts as done
    assert [c.user_id for c in repo.list_candidates("Asia/Ho_Chi_Minh", 10)] == [USER_B]
    assert repo.list_candidates("Asia/Ho_Chi_Minh", 0) == []


def test_unknown_time_zone_uses_the_default(state, repo):
    _profile(state, USER_A, "Mars/Olympus")
    (candidate,) = repo.list_candidates("Asia/Ho_Chi_Minh", 10)
    assert candidate.timezone == "Asia/Ho_Chi_Minh"


# ---------- Supabase repository: the queries it sends ----------


def _row(week_start: date = MONDAY) -> dict:
    return {
        "id": str(uuid4()),
        "user_id": str(USER_A),
        "week_start": week_start.isoformat(),
        "timezone": "Asia/Ho_Chi_Minh",
        "basis": "last_week",
        "session_ids": [str(uuid4())],
        "stats": {},
        "narrative": None,
        "plan": None,
        "source": "rule",
        "created_at": NOW.isoformat(),
        "emailed_at": None,
    }


def test_supabase_insert_ignores_a_second_row():
    client = MagicMock()
    table = client.table.return_value
    table.upsert.return_value.execute.return_value.data = []
    repo = SupabaseWeeklyReportRepo(client)
    assert repo.insert_report(USER_A, _report()) is None
    client.table.assert_called_with("weekly_reports")
    values = table.upsert.call_args.args[0]
    assert values["user_id"] == str(USER_A) and values["week_start"] == MONDAY.isoformat()
    assert table.upsert.call_args.kwargs == {
        "on_conflict": "user_id,week_start",
        "ignore_duplicates": True,
    }

    table.upsert.return_value.execute.return_value.data = [_row()]
    assert repo.insert_report(USER_A, _report()).week_start == MONDAY


def test_supabase_reads_hide_empty_weeks():
    client = MagicMock()
    query = client.table.return_value.select.return_value.eq.return_value.neq.return_value
    query.lt.return_value.order.return_value.limit.return_value.execute.return_value.data = [
        _row(date(2026, 11, 16))
    ]
    repo = SupabaseWeeklyReportRepo(client)
    rows = repo.list_reports(USER_A, MONDAY, 5)
    assert [r.week_start for r in rows] == [date(2026, 11, 16)]
    client.table.return_value.select.return_value.eq.assert_called_with("user_id", str(USER_A))
    client.table.return_value.select.return_value.eq.return_value.neq.assert_called_with(
        "basis", "none"
    )
    query.lt.assert_called_with("week_start", MONDAY.isoformat())


def test_supabase_candidates_call_the_function():
    client = MagicMock()
    client.rpc.return_value.execute.return_value.data = [
        {"user_id": str(USER_A), "timezone": "Asia/Ho_Chi_Minh", "week_start": "2026-11-23"}
    ]
    (candidate,) = SupabaseWeeklyReportRepo(client).list_candidates("Asia/Ho_Chi_Minh", 5)
    client.rpc.assert_called_with(
        "weekly_report_candidates", {"p_default_tz": "Asia/Ho_Chi_Minh", "p_limit": 5}
    )
    assert candidate.user_id == USER_A and candidate.week_start == MONDAY


# ---------- migration 0016 ----------


def test_migration_matches_the_models():
    path = DB / "migration_main" / "0016_weekly_reports.sql"
    data = path.read_bytes()
    assert not data.startswith(b"\xef\xbb\xbf")
    sql = path.read_text(encoding="utf-8")
    assert re.search(r"(?m)^-- Applied: \S", sql)  # where and when it last ran, or "not yet run"
    assert "create table if not exists public.weekly_reports" in sql
    assert "references auth.users(id) on delete cascade" in sql
    assert re.search(r"unique \(user_id, week_start\)", sql)
    assert "check (basis in ('last_week', 'recent_sessions', 'none'))" in sql
    assert "check (source in ('cerebras', 'rule', 'none'))" in sql
    assert "enable row level security" in sql
    assert "create or replace function public.weekly_report_candidates(" in sql
    assert "pg_timezone_names" in sql
    assert "date_trunc('week', now() at time zone u.tz))::date - 7" in sql
    assert re.search(
        r"revoke execute on function public\.weekly_report_candidates\(text, integer\)\s+"
        r"from public, anon, authenticated",
        sql,
    )

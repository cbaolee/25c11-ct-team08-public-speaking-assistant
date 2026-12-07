"""Monthly and Overview Report cron route and read routes (routes/period_reports.py, period.py)."""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from src.app.db.models import NewPeriodReport, NewSession, ProfileUpsert, StorageError
from src.app.main import app
from src.app.routes import period_reports
from src.app.weekly import period

TEST_USER_ID = UUID("00000000-0000-4000-8000-000000000001")
SECRET = "correct-secret"
# 1 Dec 2026, 01:00 UTC = 08:00 in Ho Chi Minh City: November is over
NOW = datetime(2026, 12, 1, 1, 0, tzinfo=UTC)
NOVEMBER = date(2026, 11, 1)


@pytest.fixture
def repos(monkeypatch):
    repos = app.dependency_overrides[period_reports.get_repos]()
    monkeypatch.setattr(repos.periods, "_now", lambda: NOW)
    monkeypatch.setattr(period_reports, "_now", lambda: NOW)
    monkeypatch.setattr(period_reports.settings, "schedule_cron_secret", SECRET)
    monkeypatch.setattr(period_reports.settings, "cerebras_api_keys", [])  # rule-based text
    return repos


def _profile(repos, timezone="Asia/Ho_Chi_Minh"):
    repos.profiles.upsert_profile(TEST_USER_ID, ProfileUpsert(target_accent="us"))
    repos.profiles.merge_preferences(TEST_USER_ID, {"timezone": timezone})


def _session(repos, at: datetime, overall=80.0):
    row = repos.sessions.create_session(
        TEST_USER_ID,
        NewSession(
            id=uuid4(),
            script_snapshot="Good morning everyone",
            status="ok",
            result={"fluency_detail": {"wpm": 150}, "alignment": []},
            result_schema_version="1",
            overall=overall,
            components={"accuracy": 90, "fluency": 70, "pronunciation": 85, "semantic": 88},
            audio_duration_s=300,
        ),
    )
    repos.weekly._state.sessions[row.id].created_at = at


def _run(client):
    return client.post("/internal/monthly-reports/run", headers={"X-Cron-Secret": SECRET})


def test_month_end():
    assert period.month_end(date(2026, 2, 1)) == date(2026, 2, 28)
    assert period.month_end(date(2028, 2, 1)) == date(2028, 2, 29)
    assert period.month_end(date(2026, 12, 1)) == date(2026, 12, 31)


def test_run_needs_the_secret(repos):
    assert TestClient(app).post("/internal/monthly-reports/run").status_code == 401


def test_run_builds_the_monthly_and_overview_reports_once(repos):
    _profile(repos)
    _session(repos, datetime(2026, 10, 20, 12, 0, tzinfo=UTC), overall=60.0)
    for day in (3, 10, 24):
        _session(repos, datetime(2026, 11, day, 12, 0, tzinfo=UTC))
    client = TestClient(app)

    first = _run(client).json()
    assert first == {"created": 1, "empty": 0, "overviews": 1, "emailed": 0, "failed": 0}
    second = _run(client).json()
    assert second == {"created": 0, "empty": 0, "overviews": 0, "emailed": 0, "failed": 0}

    monthly = client.get("/api/monthly-reports/latest").json()["report"]
    assert monthly["kind"] == "monthly" and monthly["basis"] == "month"
    assert monthly["period_start"] == "2026-11-01" and monthly["period_end"] == "2026-11-30"
    assert monthly["stats"]["sessions"] == 3
    assert monthly["narrative"]["summary"].startswith("You practiced 3 times last month")
    assert [p["day"] for p in monthly["stats"]["trend"]] == [
        "2026-11-03",
        "2026-11-10",
        "2026-11-24",
    ]
    assert monthly["plan"]["week_start"] == "2026-12-01"
    assert monthly["plan"]["items"][0]["note"] == "From your monthly report"

    overview = client.get("/api/overview-report").json()["report"]
    assert overview["kind"] == "overview" and overview["basis"] == "all"
    assert overview["period_start"] == "2026-10-20" and overview["stats"]["sessions"] == 4
    assert overview["narrative"]["summary"].startswith("You have practiced 4 times so far")


def test_empty_month_is_never_shown_and_keeps_the_overview(repos):
    _profile(repos)
    _session(repos, datetime(2026, 10, 20, 12, 0, tzinfo=UTC))
    client = TestClient(app)
    # first run ever: no November session, but an Overview Report of what there is
    assert _run(client).json()["overviews"] == 1
    assert client.get("/api/monthly-reports/latest").json() == {"report": None}
    assert client.get("/api/monthly-reports/2026-11-01").status_code == 404
    assert client.get("/api/overview-report").json()["report"]["stats"]["sessions"] == 1


def test_overview_waits_for_a_new_session(repos):
    _profile(repos)
    _session(repos, datetime(2026, 10, 20, 12, 0, tzinfo=UTC))
    old = NewPeriodReport(
        kind="overview",
        period_start=date(2026, 10, 1),
        period_end=date(2026, 10, 31),
        timezone="UTC",
        basis="all",
        session_ids=[uuid4()],
        stats={"newest_session_at": "2026-10-20T12:00:00+00:00"},
        source="rule",
    )
    repos.periods.replace_overview(TEST_USER_ID, old)
    assert _run(TestClient(app)).json()["overviews"] == 0
    assert repos.periods.get_overview(TEST_USER_ID).period_start == date(2026, 10, 1)


def test_new_overview_replaces_the_old_one(repos):
    _profile(repos)
    _session(repos, datetime(2026, 11, 5, 12, 0, tzinfo=UTC), overall=90.0)
    old = NewPeriodReport(
        kind="overview",
        period_start=date(2026, 10, 1),
        period_end=date(2026, 10, 31),
        timezone="UTC",
        basis="all",
        session_ids=[uuid4()],
        stats={"newest_session_at": "2026-10-20T12:00:00+00:00", "scores": {"overall": 80.0}},
        source="rule",
    )
    repos.periods.replace_overview(TEST_USER_ID, old)
    assert _run(TestClient(app)).json()["overviews"] == 1
    overview = TestClient(app).get("/api/overview-report").json()["report"]
    assert overview["stats"]["change"]["overall"] == 10.0
    rows = [k for k in repos.periods._state.period_reports if k[1] == "overview"]
    assert len(rows) == 1


def test_list_pages_and_keep_months(repos, monkeypatch):
    monkeypatch.setitem(period_reports.CONSTANTS["monthly_report"], "page_size", 2)
    monkeypatch.setitem(period_reports.CONSTANTS["monthly_report"], "keep_months", 3)
    _profile(repos)
    month = NOVEMBER
    for _ in range(4):
        month = (month - timedelta(days=1)).replace(day=1)
        repos.periods.insert_monthly(
            TEST_USER_ID,
            NewPeriodReport(
                kind="monthly",
                period_start=month,
                period_end=period.month_end(month),
                timezone="UTC",
                basis="month",
                session_ids=[uuid4()],
                source="rule",
            ),
        )
    _session(repos, datetime(2026, 11, 5, 12, 0, tzinfo=UTC))
    client = TestClient(app)
    _run(client)
    first = client.get("/api/monthly-reports").json()
    assert [r["period_start"] for r in first["reports"]] == ["2026-11-01", "2026-10-01"]
    second = client.get("/api/monthly-reports", params={"before": first["next_before"]}).json()
    assert [r["period_start"] for r in second["reports"]] == ["2026-09-01"]
    assert second["next_before"] is None


def test_email_goes_when_the_switch_is_on(repos, monkeypatch):
    _profile(repos)
    repos.profiles.merge_preferences(TEST_USER_ID, {"email_weekly_report": True})
    _session(repos, datetime(2026, 11, 5, 12, 0, tzinfo=UTC))
    sent = []
    monkeypatch.setattr(
        period_reports.mailer, "send_monthly_report", lambda to, r, name: sent.append(r)
    )
    auth = app.dependency_overrides[period_reports.get_auth]()
    monkeypatch.setattr(auth, "email_for_user", lambda user_id: "user@example.com")
    result = _run(TestClient(app)).json()
    assert result["emailed"] == 1 and sent[0]["period_start"] == "2026-11-01"


def test_storage_errors(repos, monkeypatch):
    _profile(repos)

    def broken(*args, **kwargs):
        raise StorageError("down")

    monkeypatch.setattr(repos.sessions, "list_scored_before", broken)
    assert _run(TestClient(app)).json()["failed"] == 1
    monkeypatch.setattr(repos.periods, "get_overview", broken)
    assert TestClient(app).get("/api/overview-report").status_code == 503
    monkeypatch.setattr(repos.periods, "list_monthly_candidates", broken)
    assert _run(TestClient(app)).status_code == 503


def test_delete_hides_monthly_and_weekly_reports(repos):
    _profile(repos)
    _session(repos, datetime(2026, 11, 5, 12, 0, tzinfo=UTC))
    client = TestClient(app)
    _run(client)
    assert client.delete("/api/monthly-reports/2026-11-01").json() == {"deleted": 1}
    assert client.get("/api/monthly-reports/latest").json() == {"report": None}
    assert client.delete("/api/monthly-reports/2026-11-01").status_code == 404
    # the hidden month is not built again
    assert _run(client).json()["created"] == 0
    assert client.delete("/api/monthly-reports").json() == {"deleted": 0}
    assert client.delete("/api/weekly-reports").json() == {"deleted": 0}

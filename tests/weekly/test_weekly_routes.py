"""Weekly Report cron route and read routes (routes/weekly.py, weekly/job.py)."""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from src.app.db.factory import get_repos
from src.app.db.models import NewSession, NewWeeklyReport, ProfileUpsert, StorageError
from src.app.main import app
from src.app.routes import weekly

TEST_USER_ID = UUID("00000000-0000-4000-8000-000000000001")
SECRET = "correct-secret"
# Monday 30 Nov 2026, 01:00 UTC = 08:00 in Ho Chi Minh City: the week of 23 Nov is over
NOW = datetime(2026, 11, 30, 1, 0, tzinfo=UTC)
LAST_MONDAY = date(2026, 11, 23)


@pytest.fixture
def repos(monkeypatch):
    repos = app.dependency_overrides[get_repos]()
    monkeypatch.setattr(repos.weekly, "_now", lambda: NOW)
    monkeypatch.setattr(weekly, "_now", lambda: NOW)
    monkeypatch.setattr(weekly.settings, "schedule_cron_secret", SECRET)
    monkeypatch.setattr(weekly.settings, "cerebras_api_keys", [])  # rule-based text, no network
    return repos


def _profile(repos, user_id=TEST_USER_ID, timezone="Asia/Ho_Chi_Minh"):
    repos.profiles.upsert_profile(user_id, ProfileUpsert(target_accent="us"))
    repos.profiles.merge_preferences(user_id, {"timezone": timezone})


def _session(repos, at: datetime, user_id=TEST_USER_ID, overall=80.0):
    row = repos.sessions.create_session(
        user_id,
        NewSession(
            id=uuid4(),
            script_snapshot="Good morning everyone",
            status="ok",
            result={
                "fluency_detail": {"wpm": 150},
                "alignment": [{"status": "sub", "ref_word": "morning"}],
            },
            result_schema_version="1",
            overall=overall,
            components={"accuracy": 90, "fluency": 70, "pronunciation": 85, "semantic": 88},
            audio_duration_s=300,
            topic="Wildlife",
        ),
    )
    # sessions get created_at = now(); move them into the reported week
    repos.weekly._state.sessions[row.id].created_at = at


def _run(client):
    return client.post("/internal/weekly-reports/run", headers={"X-Cron-Secret": SECRET})


def test_run_needs_the_secret(repos, monkeypatch):
    client = TestClient(app)
    assert client.post("/internal/weekly-reports/run").status_code == 401
    wrong = client.post("/internal/weekly-reports/run", headers={"X-Cron-Secret": "x"})
    assert wrong.json()["error_code"] == "not_authenticated"
    monkeypatch.setattr(weekly.settings, "schedule_cron_secret", "")
    assert _run(client).json()["error_code"] == "cron_unconfigured"


def test_run_builds_one_report_per_week(repos):
    _profile(repos)
    for day in (0, 2, 4):
        _session(repos, datetime(2026, 11, 23 + day, 12, 0, tzinfo=UTC))
    client = TestClient(app)

    first = _run(client)
    assert first.status_code == 200
    assert first.json() == {"created": 1, "empty": 0, "emailed": 0, "failed": 0}
    # no second row, no second email
    assert _run(client).json() == {"created": 0, "empty": 0, "emailed": 0, "failed": 0}

    body = client.get("/api/weekly-reports/latest").json()["report"]
    assert body["week_start"] == "2026-11-23" and body["week_end"] == "2026-11-29"
    assert body["basis"] == "last_week" and body["source"] == "rule"
    assert body["stats"]["sessions"] == 3 and body["stats"]["minutes"] == 15.0
    assert body["stats"]["mistake_words"] == [{"word": "morning", "count": 3}]
    assert body["narrative"]["summary"].startswith("You practiced 3 times last week")
    assert body["plan"]["week_start"] == "2026-11-30" and body["plan"]["sessions"] == 4
    assert "session_ids" not in body


def test_few_sessions_use_the_recent_ones(repos):
    _profile(repos)
    _session(repos, datetime(2026, 11, 10, 12, 0, tzinfo=UTC))
    _session(repos, datetime(2026, 11, 24, 12, 0, tzinfo=UTC))
    _run(TestClient(app))
    report = TestClient(app).get("/api/weekly-reports/latest").json()["report"]
    assert report["basis"] == "recent_sessions"
    assert report["narrative"]["summary"].startswith("Based on your last 2 sessions.")


def test_no_session_stores_an_empty_week_that_is_never_shown(repos):
    _profile(repos)
    client = TestClient(app)
    assert _run(client).json() == {"created": 0, "empty": 1, "emailed": 0, "failed": 0}
    assert _run(client).json() == {"created": 0, "empty": 0, "emailed": 0, "failed": 0}
    assert client.get("/api/weekly-reports/latest").json() == {"report": None}
    assert client.get(f"/api/weekly-reports/{LAST_MONDAY}").status_code == 404


def test_session_after_the_week_is_not_counted(repos):
    _profile(repos)
    _session(repos, NOW - timedelta(minutes=5))  # Monday morning of the new week
    assert _run(TestClient(app)).json()["empty"] == 1


def test_the_previous_report_gives_the_change(repos):
    _profile(repos)
    previous = NewWeeklyReport(
        week_start=date(2026, 11, 16),
        timezone="Asia/Ho_Chi_Minh",
        basis="last_week",
        session_ids=[uuid4()],
        stats={"scores": {"overall": 70.0}},
        source="rule",
    )
    repos.weekly.insert_report(TEST_USER_ID, previous)
    _session(repos, datetime(2026, 11, 24, 12, 0, tzinfo=UTC), overall=75.0)
    _run(TestClient(app))
    report = TestClient(app).get("/api/weekly-reports/latest").json()["report"]
    assert report["stats"]["change"]["overall"] == 5.0


def test_list_pages_and_one_week(repos, monkeypatch):
    monkeypatch.setitem(weekly.CONSTANTS["weekly_report"], "page_size", 2)
    for weeks_ago in range(1, 5):
        repos.weekly.insert_report(
            TEST_USER_ID,
            NewWeeklyReport(
                week_start=LAST_MONDAY - timedelta(days=7 * (weeks_ago - 1)),
                timezone="UTC",
                basis="last_week",
                session_ids=[uuid4()],
                source="rule",
            ),
        )
    client = TestClient(app)
    first = client.get("/api/weekly-reports").json()
    assert [r["week_start"] for r in first["reports"]] == ["2026-11-23", "2026-11-16"]
    assert first["next_before"] == "2026-11-16"
    second = client.get("/api/weekly-reports", params={"before": first["next_before"]}).json()
    assert [r["week_start"] for r in second["reports"]] == ["2026-11-09", "2026-11-02"]
    assert second["next_before"] is None
    one = client.get("/api/weekly-reports/2026-11-09").json()["report"]
    assert one["week_start"] == "2026-11-09"
    assert client.get("/api/weekly-reports/not-a-date").status_code == 422


def test_old_reports_are_deleted_after_keep_weeks(repos, monkeypatch):
    monkeypatch.setitem(weekly.CONSTANTS["weekly_report"], "keep_weeks", 2)
    _profile(repos)
    for weeks_ago in (1, 2, 3):
        repos.weekly.insert_report(
            TEST_USER_ID,
            NewWeeklyReport(
                week_start=LAST_MONDAY - timedelta(days=7 * weeks_ago),
                timezone="UTC",
                basis="last_week",
                session_ids=[uuid4()],
                source="rule",
            ),
        )
    _session(repos, datetime(2026, 11, 24, 12, 0, tzinfo=UTC))
    _run(TestClient(app))
    weeks = [r.week_start for r in repos.weekly.list_reports(TEST_USER_ID, None, 10)]
    assert weeks == [LAST_MONDAY, date(2026, 11, 16)]


def test_storage_errors(repos, monkeypatch):
    _profile(repos)

    def broken(*args, **kwargs):
        raise StorageError("down")

    monkeypatch.setattr(repos.sessions, "list_scored_before", broken)
    assert _run(TestClient(app)).json() == {"created": 0, "empty": 0, "emailed": 0, "failed": 1}
    monkeypatch.setattr(repos.weekly, "get_latest", broken)
    response = TestClient(app).get("/api/weekly-reports/latest")
    assert response.status_code == 503
    monkeypatch.setattr(repos.weekly, "list_candidates", broken)
    assert _run(TestClient(app)).status_code == 503


def test_timezone_preference_is_checked():
    client = TestClient(app)
    repos = app.dependency_overrides[get_repos]()
    _profile(repos)
    ok = client.patch("/api/profile", json={"preferences": {"timezone": "Europe/Paris"}})
    assert ok.status_code == 200
    assert ok.json()["preferences"]["timezone"] == "Europe/Paris"
    bad = client.patch("/api/profile", json={"preferences": {"timezone": "Mars/Olympus"}})
    assert bad.status_code == 422

"""Weekly Report Email: rendering (mailer.py) and when the cron run sends it (routes/weekly.py)."""

from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from src.app.auth import get_auth
from src.app.db.factory import get_repos
from src.app.db.models import NewSession, ProfileUpsert
from src.app.main import app
from src.app.routes import weekly
from src.app.schedule import mailer

TEST_USER_ID = UUID("00000000-0000-4000-8000-000000000001")
NOW = datetime(2026, 11, 30, 1, 0, tzinfo=UTC)
REPORT = {
    "week_start": "2026-11-23",
    "week_end": "2026-11-29",
    "basis": "last_week",
    "stats": {
        "sessions": 3,
        "scores": {"overall": 76.2},
        "change": {"overall": -3.5},
        "practice_next": [{"id": "missed_words"}, {"id": "speed_up"}],
        "mistake_words": [{"word": "habitat", "count": 2}, {"word": "species", "count": 1}],
        "wpm": {"average": 122.5, "low": 130, "high": 160},
        "trend": [{"day": "2026-11-24", "overall": 70.0}, {"day": "2026-11-26", "overall": 80.0}],
    },
    "narrative": {
        "summary": "You practiced 3 times.",
        "went_well": "Accuracy <b>improved</b>.",
        "needs_work": "Fluency and pacing is at 61.5.",
        "practice_next": [{"id": "keep_going", "text": "Practise again."}],
    },
}


class FakeSMTP:
    sent = []

    def __init__(self, *args, **kwargs):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *args):
        pass

    def starttls(self, **kwargs):
        pass

    def send_message(self, message):
        FakeSMTP.sent.append(message)


@pytest.fixture
def smtp(monkeypatch):
    FakeSMTP.sent = []
    monkeypatch.setattr(
        mailer,
        "settings",
        SimpleNamespace(
            smtp_host="example",
            smtp_port=587,
            smtp_user="",
            smtp_password="",
            smtp_from="a@b",
            app_url="https://example.org/",
            app_env="prod",
        ),
    )
    monkeypatch.setattr(mailer.smtplib, "SMTP", FakeSMTP)
    return FakeSMTP


def test_values_show_the_period_and_the_change():
    values = mailer.weekly_report_values(REPORT, "Vi")
    assert values["greeting"] == "Hi Vi,"
    assert values["period"] == "Your practice from 23 Nov 2026 to 29 Nov 2026."
    assert values["summary"] == "You practiced 3 times."
    assert values["score"] == "76.2 (-3.5 since the last report)"
    recent = REPORT | {"basis": "recent_sessions"}
    assert (
        "Based on your last 3 sessions, up to 29 Nov 2026."
        in mailer.weekly_report_values(recent, None)["period"]
    )


def test_email_has_the_report_link_and_escapes_text(smtp):
    mailer.send_weekly_report("user@example.com", REPORT, "Vi")
    (message,) = smtp.sent
    assert message["Subject"] == "Voxora Speaking Assistant - Your last week report"
    text = message.get_body(("plain",)).get_content()
    page = message.get_body(("html",)).get_content()
    assert "Open report: https://example.org/?weekly=2026-11-23" in text
    assert "- Words missed: habitat, species\n" in text
    assert "- Push pace: 122.5 → 130 wpm\n" in text
    assert "Trend" not in text and "Overall score by day" not in page  # no line chart in email
    assert "habitat</span>" in page
    assert "Needs work: Fluency and pacing is at 61.5." in text
    assert 'href="https://example.org/?weekly=2026-11-23"' in page
    assert "Accuracy &lt;b&gt;improved&lt;/b&gt;." in page
    assert "$" not in text and "$" not in page  # every placeholder was filled


def test_email_has_the_same_parts_as_the_weekly_card(smtp):
    report = {
        **REPORT,
        "stats": {
            **REPORT["stats"],
            "scores": {"overall": 76.2, "accuracy": 80.0, "semantic": 55.5},
            "change": {"overall": -3.5, "accuracy": 4.0, "semantic": None},
        },
        "plan": {"items": [{"date": "2026-12-01", "time": "19:00", "duration_min": 10}]},
    }
    mailer.send_weekly_report("user@example.com", report, "Vi")
    (message,) = smtp.sent
    text = message.get_body(("plain",)).get_content()
    page = message.get_body(("html",)).get_content()
    assert "Scores by part:\n- Accuracy: 80 (+4)\n- Meaning match: 55.5\n" in text
    assert "Fluency and pacing:" not in text  # a part without a score is left out
    assert "Recommended plan:\n- Tue 1 Dec at 19:00, 10 min\n" in text
    assert "height:88px" in page  # Accuracy 80 as a column, like the Report Card
    assert "Tue 1 Dec</span>" in page and "1 session at 19:00, 10 min each" in page
    assert "$" not in text and "$" not in page


def test_email_without_scores_or_plan_skips_those_parts(smtp):
    mailer.send_weekly_report("user@example.com", REPORT, "Vi")
    text = smtp.sent[0].get_body(("plain",)).get_content()
    assert "Scores by part" not in text and "Plan for this week" not in text


def test_smtp_errors_become_mail_errors(smtp, monkeypatch):
    def broken(*args, **kwargs):
        raise OSError("refused")

    monkeypatch.setattr(mailer.smtplib, "SMTP", broken)
    with pytest.raises(mailer.MailError):
        mailer.send_weekly_report("user@example.com", REPORT, None)


def _setup(monkeypatch, email_on):
    repos = app.dependency_overrides[get_repos]()
    monkeypatch.setattr(repos.weekly, "_now", lambda: NOW)
    monkeypatch.setattr(weekly, "_now", lambda: NOW)
    monkeypatch.setattr(weekly.settings, "schedule_cron_secret", "s")
    monkeypatch.setattr(weekly.settings, "cerebras_api_keys", [])
    repos.profiles.upsert_profile(TEST_USER_ID, ProfileUpsert(target_accent="us"))
    if email_on is not None:
        repos.profiles.merge_preferences(TEST_USER_ID, {"email_weekly_report": email_on})
    row = repos.sessions.create_session(
        TEST_USER_ID,
        NewSession(
            id=uuid4(),
            script_snapshot="Hello",
            status="ok",
            result={},
            result_schema_version="1",
            overall=80,
            components={"accuracy": 80},
        ),
    )
    repos.weekly._state.sessions[row.id].created_at = datetime(2026, 11, 24, tzinfo=UTC)
    auth = app.dependency_overrides[get_auth]()
    monkeypatch.setattr(auth, "email_for_user", lambda user_id: "user@example.com")
    sent = []
    monkeypatch.setattr(weekly.mailer, "send_weekly_report", lambda *a: sent.append(a))
    return repos, sent


@pytest.mark.parametrize(("email_on", "count"), [(True, 1), (False, 0), (None, 0)])
def test_run_sends_only_when_turned_on(monkeypatch, email_on, count):
    repos, sent = _setup(monkeypatch, email_on)
    client = TestClient(app)
    first = client.post("/internal/weekly-reports/run", headers={"X-Cron-Secret": "s"}).json()
    again = client.post("/internal/weekly-reports/run", headers={"X-Cron-Secret": "s"}).json()
    assert first["emailed"] == count and again["emailed"] == 0
    assert len(sent) == count
    latest = repos.weekly.get_latest(TEST_USER_ID)
    assert (latest.emailed_at is not None) == bool(count)
    if count:
        to, report, name = sent[0]
        assert to == "user@example.com" and report["week_start"] == "2026-11-23"


def test_a_failed_email_keeps_the_report(monkeypatch):
    repos, _ = _setup(monkeypatch, True)

    def broken(*args):
        raise mailer.MailError("down")

    monkeypatch.setattr(weekly.mailer, "send_weekly_report", broken)
    body = (
        TestClient(app).post("/internal/weekly-reports/run", headers={"X-Cron-Secret": "s"}).json()
    )
    assert body["created"] == 1 and body["emailed"] == 0
    assert repos.weekly.get_latest(TEST_USER_ID).emailed_at is None


def test_preference_is_a_strict_bool():
    client = TestClient(app)
    repos = app.dependency_overrides[get_repos]()
    repos.profiles.upsert_profile(TEST_USER_ID, ProfileUpsert(target_accent="us"))
    ok = client.patch("/api/profile", json={"preferences": {"email_weekly_report": True}})
    assert ok.status_code == 200 and ok.json()["preferences"]["email_weekly_report"] is True
    bad = client.patch("/api/profile", json={"preferences": {"email_weekly_report": "yes"}})
    assert bad.status_code == 422

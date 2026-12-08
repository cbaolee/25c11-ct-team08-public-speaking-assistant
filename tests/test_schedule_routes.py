from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from src.app.auth import get_auth
from src.app.db.factory import get_repos
from src.app.db.models import ProfileUpsert, StorageError
from src.app.main import app
from src.app.routes import schedule
from src.app.schedule import mailer

TEST_USER_ID = UUID("00000000-0000-4000-8000-000000000001")


def _event(day="2026-12-02", time="22:00", timezone="UTC"):
    return {
        "date": day,
        "time": time,
        "all_day": False,
        "timezone": timezone,
        "duration_min": 10,
        "category": "sports",
        "color": "lime",
        "script": {"kind": "free"},
        "note": "Practice",
        "recurrence": {"kind": "none", "days": [], "end": {"kind": "never"}},
    }


def test_schedule_reminder_endpoint_requires_config(monkeypatch, caplog):
    monkeypatch.setattr(schedule.settings, "schedule_cron_secret", "")
    schedule._cron_secret_missing_logged = False
    client = TestClient(app)

    first = client.post("/internal/schedule/reminders/run")
    second = client.post("/internal/schedule/reminders/run")

    assert first.status_code == 503
    assert second.status_code == 503
    assert first.json()["error_code"] == "cron_unconfigured"
    assert sum("SCHEDULE_CRON_SECRET is not configured" in r.message for r in caplog.records) == 1


def test_schedule_reminder_endpoint_rejects_wrong_secret(monkeypatch):
    monkeypatch.setattr(schedule.settings, "schedule_cron_secret", "correct-secret")
    client = TestClient(app)

    missing = client.post("/internal/schedule/reminders/run")
    wrong = client.post(
        "/internal/schedule/reminders/run",
        headers={"X-Cron-Secret": "wrong-secret"},
    )

    assert missing.status_code == 401
    assert wrong.status_code == 401
    assert missing.json()["error_code"] == "not_authenticated"


def test_schedule_reminder_endpoint_accepts_correct_secret(monkeypatch):
    monkeypatch.setattr(schedule.settings, "schedule_cron_secret", "correct-secret")
    client = TestClient(app)

    response = client.post(
        "/internal/schedule/reminders/run",
        headers={"X-Cron-Secret": "correct-secret"},
    )

    assert response.status_code == 200
    assert response.json() == {"sent": 0, "skipped": 0, "failed": 0}


def test_schedule_reminder_claims_once_and_sends_once(monkeypatch, caplog):
    monkeypatch.setattr(schedule.settings, "schedule_cron_secret", "correct-secret")
    monkeypatch.setattr(
        schedule,
        "_now",
        lambda: datetime(2026, 12, 2, 12, 0, tzinfo=UTC),
    )
    sent = []
    auth = app.dependency_overrides[get_auth]()
    monkeypatch.setattr(auth, "email_for_user", lambda user_id: "reminder@example.com")
    monkeypatch.setattr(
        mailer,
        "send_reminder",
        lambda to, occ, name: sent.append((to, occ["day"])),
    )
    client = TestClient(app)

    created = client.post("/api/schedule/events", json=_event())
    assert created.status_code == 201
    monkeypatch.setattr(
        schedule,
        "_now",
        lambda: datetime(2026, 12, 2, 21, 31, tzinfo=UTC),
    )

    first = client.post(
        "/internal/schedule/reminders/run",
        headers={"X-Cron-Secret": "correct-secret"},
    )
    second = client.post(
        "/internal/schedule/reminders/run",
        headers={"X-Cron-Secret": "correct-secret"},
    )

    assert first.status_code == 200
    assert first.json()["sent"] == 1
    assert second.json() == {"sent": 0, "skipped": 0, "failed": 0}
    assert len(sent) == 1
    assert sent[0][0] == "reminder@example.com"
    assert sent[0][1].isoformat() == "2026-12-02"
    assert all("reminder@example.com" not in record.message for record in caplog.records)


def test_schedule_reminder_honors_email_preference(monkeypatch):
    monkeypatch.setattr(schedule.settings, "schedule_cron_secret", "correct-secret")
    monkeypatch.setattr(
        schedule,
        "_now",
        lambda: datetime(2026, 12, 2, 12, 0, tzinfo=UTC),
    )
    repos = app.dependency_overrides[get_repos]()
    repos.profiles.upsert_profile(
        TEST_USER_ID,
        ProfileUpsert(target_accent="american", display_name="Test"),
    )
    repos.profiles.merge_preferences(TEST_USER_ID, {"email_reminders": False})
    sent = []
    monkeypatch.setattr(mailer, "send_reminder", lambda to, occ, name: sent.append(to))
    client = TestClient(app)

    assert client.post("/api/schedule/events", json=_event()).status_code == 201
    monkeypatch.setattr(
        schedule,
        "_now",
        lambda: datetime(2026, 12, 2, 21, 31, tzinfo=UTC),
    )
    response = client.post(
        "/internal/schedule/reminders/run",
        headers={"X-Cron-Secret": "correct-secret"},
    )

    assert response.status_code == 200
    assert response.json() == {"sent": 0, "skipped": 0, "failed": 0}
    assert sent == []


def test_schedule_reminder_missing_preference_still_sends(monkeypatch):
    monkeypatch.setattr(schedule.settings, "schedule_cron_secret", "correct-secret")
    monkeypatch.setattr(
        schedule,
        "_now",
        lambda: datetime(2026, 12, 2, 12, 0, tzinfo=UTC),
    )
    sent = []
    auth = app.dependency_overrides[get_auth]()
    monkeypatch.setattr(auth, "email_for_user", lambda user_id: "reminder@example.com")
    monkeypatch.setattr(mailer, "send_reminder", lambda to, occ, name: sent.append(to))
    client = TestClient(app)
    assert client.post("/api/schedule/events", json=_event()).status_code == 201
    monkeypatch.setattr(
        schedule,
        "_now",
        lambda: datetime(2026, 12, 2, 21, 31, tzinfo=UTC),
    )

    response = client.post(
        "/internal/schedule/reminders/run",
        headers={"X-Cron-Secret": "correct-secret"},
    )

    assert response.json()["sent"] == 1
    assert sent == ["reminder@example.com"]


def test_schedule_reminder_outside_grace_does_not_send(monkeypatch):
    monkeypatch.setattr(schedule.settings, "schedule_cron_secret", "correct-secret")
    monkeypatch.setattr(
        schedule,
        "_now",
        lambda: datetime(2026, 12, 2, 12, 0, tzinfo=UTC),
    )
    client = TestClient(app)
    assert client.post("/api/schedule/events", json=_event()).status_code == 201
    monkeypatch.setattr(
        schedule,
        "_now",
        lambda: datetime(2026, 12, 2, 21, 10, tzinfo=UTC),
    )

    response = client.post(
        "/internal/schedule/reminders/run",
        headers={"X-Cron-Secret": "correct-secret"},
    )

    assert response.json() == {"sent": 0, "skipped": 0, "failed": 0}


def test_schedule_reminder_created_too_close_is_skipped(monkeypatch):
    monkeypatch.setattr(schedule.settings, "schedule_cron_secret", "correct-secret")
    fixed = datetime(2026, 12, 2, 21, 31, tzinfo=UTC)
    monkeypatch.setattr(schedule, "_now", lambda: fixed)
    client = TestClient(app)
    assert client.post("/api/schedule/events", json=_event()).status_code == 201

    response = client.post(
        "/internal/schedule/reminders/run",
        headers={"X-Cron-Secret": "correct-secret"},
    )

    assert response.json() == {"sent": 0, "skipped": 1, "failed": 0}


def test_schedule_reminder_does_not_send_at_or_after_start(monkeypatch):
    monkeypatch.setattr(schedule.settings, "schedule_cron_secret", "correct-secret")
    monkeypatch.setattr(
        schedule,
        "_now",
        lambda: datetime(2026, 12, 2, 12, 0, tzinfo=UTC),
    )
    client = TestClient(app)
    assert client.post("/api/schedule/events", json=_event()).status_code == 201
    monkeypatch.setattr(
        schedule,
        "_now",
        lambda: datetime(2026, 12, 2, 22, 0, tzinfo=UTC),
    )

    response = client.post(
        "/internal/schedule/reminders/run",
        headers={"X-Cron-Secret": "correct-secret"},
    )

    assert response.json() == {"sent": 0, "skipped": 0, "failed": 0}


def test_schedule_reminder_uses_event_timezone(monkeypatch):
    monkeypatch.setattr(schedule.settings, "schedule_cron_secret", "correct-secret")
    monkeypatch.setattr(
        schedule,
        "_now",
        lambda: datetime(2026, 12, 2, 12, 0, tzinfo=UTC),
    )
    sent = []
    auth = app.dependency_overrides[get_auth]()
    monkeypatch.setattr(auth, "email_for_user", lambda user_id: "reminder@example.com")
    monkeypatch.setattr(mailer, "send_reminder", lambda to, occ, name: sent.append(occ))
    client = TestClient(app)
    assert (
        client.post(
            "/api/schedule/events",
            json=_event(time="22:00", timezone="Asia/Ho_Chi_Minh"),
        ).status_code
        == 201
    )
    monkeypatch.setattr(
        schedule,
        "_now",
        lambda: datetime(2026, 12, 2, 14, 31, tzinfo=UTC),
    )

    response = client.post(
        "/internal/schedule/reminders/run",
        headers={"X-Cron-Secret": "correct-secret"},
    )

    assert response.json()["sent"] == 1
    assert len(sent) == 1


def test_schedule_reminder_mail_error_is_not_retried(monkeypatch):
    monkeypatch.setattr(schedule.settings, "schedule_cron_secret", "correct-secret")
    monkeypatch.setattr(
        schedule,
        "_now",
        lambda: datetime(2026, 12, 2, 12, 0, tzinfo=UTC),
    )
    auth = app.dependency_overrides[get_auth]()
    monkeypatch.setattr(auth, "email_for_user", lambda user_id: "reminder@example.com")

    def fail(to, occurrence, display_name):
        raise mailer.MailError("delivery failed")

    monkeypatch.setattr(mailer, "send_reminder", fail)
    client = TestClient(app)
    assert client.post("/api/schedule/events", json=_event()).status_code == 201
    monkeypatch.setattr(
        schedule,
        "_now",
        lambda: datetime(2026, 12, 2, 21, 31, tzinfo=UTC),
    )

    first = client.post(
        "/internal/schedule/reminders/run",
        headers={"X-Cron-Secret": "correct-secret"},
    )
    second = client.post(
        "/internal/schedule/reminders/run",
        headers={"X-Cron-Secret": "correct-secret"},
    )

    assert first.json()["failed"] == 1
    assert second.json() == {"sent": 0, "skipped": 0, "failed": 0}


def test_create_list_patch_delete_schedule(monkeypatch):
    fixed = datetime(2026, 11, 28, 12, 0, tzinfo=UTC)
    monkeypatch.setattr(schedule, "_now", lambda: fixed)
    client = TestClient(app)

    created = client.post("/api/schedule/events", json=_event())
    assert created.status_code == 201
    event_id = created.json()["id"]

    listed = client.get("/api/schedule", params={"from": "2026-12-01", "to": "2026-12-31"})
    assert listed.status_code == 200
    assert listed.json()["events"][0]["id"] == event_id

    patched = client.patch(
        f"/api/schedule/events/{event_id}/occurrences/2026-12-02",
        json={"note": "Updated"},
    )
    assert patched.status_code == 200
    assert patched.json()["events"][0]["note"] == "Updated"

    deleted = client.delete(f"/api/schedule/events/{event_id}/occurrences/2026-12-02")
    assert deleted.status_code == 204


def test_checkin_and_complete(monkeypatch):
    fixed = datetime(2026, 11, 28, 12, 0, tzinfo=UTC)
    monkeypatch.setattr(schedule, "_now", lambda: fixed)
    monkeypatch.setattr(schedule, "_script_matches_category", lambda script, category: True)
    client = TestClient(app)
    repos = app.dependency_overrides[get_repos]()

    event = client.post("/api/schedule/events", json=_event()).json()

    first = client.post(
        "/api/schedule/checkins",
        json={"event_id": event["id"], "day": "2026-12-02"},
    )
    assert first.json()["error_code"] == "not_started"

    monkeypatch.setattr(
        schedule,
        "_now",
        lambda: datetime(2026, 12, 2, 22, 30, tzinfo=UTC),
    )
    checkin = client.post(
        "/api/schedule/checkins",
        json={"event_id": event["id"], "day": "2026-12-02"},
    )
    assert checkin.status_code == 200

    session_id = uuid4()
    monkeypatch.setattr(
        repos.sessions,
        "get_session",
        lambda user_id, sid: SimpleNamespace(
            status="ok",
            overall=80.0,
            created_at=datetime(2026, 12, 2, 22, 31, tzinfo=UTC),
            audio_duration_s=600.0,
            script_id=None,
            script_kind="free",
            script_snapshot="A speech about sports training and teams.",
        ),
    )
    complete = client.post(
        f"/api/schedule/checkins/{event['id']}/2026-12-02/complete",
        json={"session_id": str(session_id)},
    )
    assert complete.status_code == 200, complete.json()
    assert complete.json()["done_at"] is not None

    repeated = client.post(
        f"/api/schedule/checkins/{event['id']}/2026-12-02/complete",
        json={"session_id": str(session_id)},
    )
    assert repeated.json()["done_at"] == complete.json()["done_at"]


def test_auto_complete_creates_checkin_for_matching_practice(monkeypatch):
    monkeypatch.setattr(schedule, "_now", lambda: datetime(2026, 12, 1, 12, 0, tzinfo=UTC))
    monkeypatch.setattr(schedule, "_script_matches_category", lambda script, category: True)
    client = TestClient(app)
    repos = app.dependency_overrides[get_repos]()
    event = client.post("/api/schedule/events", json=_event()).json()
    session_id = uuid4()
    session = SimpleNamespace(
        id=session_id,
        status="ok",
        overall=80.0,
        created_at=datetime(2026, 12, 2, 22, 30, tzinfo=UTC),
        audio_duration_s=600.0,
        script_id=None,
        script_kind="free",
        script_snapshot="A speech about sports training and teams.",
    )
    monkeypatch.setattr(repos.sessions, "get_session", lambda user_id, sid: session)

    response = client.post("/api/schedule/auto-complete", json={"session_id": str(session_id)})

    assert response.status_code == 200
    assert response.json()["matched"] is True
    assert response.json()["event_id"] == event["id"]
    listed = client.get("/api/schedule", params={"from": "2026-12-02", "to": "2026-12-02"})
    assert listed.json()["checkins"][0]["session_id"] == str(session_id)
    assert listed.json()["checkins"][0]["done_at"] is not None


def test_auto_complete_requires_scheduled_duration(monkeypatch):
    monkeypatch.setattr(schedule, "_now", lambda: datetime(2026, 12, 1, 12, 0, tzinfo=UTC))
    monkeypatch.setattr(schedule, "_script_matches_category", lambda script, category: True)
    client = TestClient(app)
    repos = app.dependency_overrides[get_repos]()
    client.post("/api/schedule/events", json=_event())
    session_id = uuid4()
    session = SimpleNamespace(
        id=session_id,
        status="ok",
        overall=80.0,
        created_at=datetime(2026, 12, 2, 22, 30, tzinfo=UTC),
        audio_duration_s=599.0,
        script_id=None,
        script_kind="free",
        script_snapshot="A speech about sports training and teams.",
    )
    monkeypatch.setattr(repos.sessions, "get_session", lambda user_id, sid: session)

    response = client.post("/api/schedule/auto-complete", json={"session_id": str(session_id)})

    assert response.status_code == 200
    assert response.json() == {"matched": False}


def test_auto_complete_requires_category_match(monkeypatch):
    monkeypatch.setattr(schedule, "_now", lambda: datetime(2026, 12, 1, 12, 0, tzinfo=UTC))
    monkeypatch.setattr(schedule, "_script_matches_category", lambda script, category: False)
    client = TestClient(app)
    repos = app.dependency_overrides[get_repos]()
    client.post("/api/schedule/events", json=_event())
    session_id = uuid4()
    session = SimpleNamespace(
        id=session_id,
        status="ok",
        overall=80.0,
        created_at=datetime(2026, 12, 2, 22, 30, tzinfo=UTC),
        audio_duration_s=600.0,
        script_id=None,
        script_kind="free",
        script_snapshot="A speech about wildlife and habitats.",
    )
    monkeypatch.setattr(repos.sessions, "get_session", lambda user_id, sid: session)

    response = client.post("/api/schedule/auto-complete", json={"session_id": str(session_id)})

    assert response.status_code == 200
    assert response.json() == {"matched": False}


def test_script_category_inference_requires_clear_alignment(monkeypatch):
    seen = {}

    def check(**kwargs):
        seen.update(kwargs)
        return SimpleNamespace(
            reason="safe",
            selected_score=0.5,
            best_other_score=0.3,
        )

    monkeypatch.setattr(schedule, "check_category_alignment", check)

    assert schedule._script_matches_category("sports practice speech", "sports") is True
    assert seen["selected_category"] == "sports"
    assert seen["whole_text"] == "sports practice speech"
    assert seen["allow_llm"] is False

    monkeypatch.setattr(
        schedule,
        "check_category_alignment",
        lambda **kwargs: SimpleNamespace(
            reason="safe",
            selected_score=0.3,
            best_other_score=0.5,
        ),
    )
    assert schedule._script_matches_category("sports practice speech", "sports") is False


def test_auto_complete_requires_matching_script_type(monkeypatch):
    monkeypatch.setattr(schedule, "_now", lambda: datetime(2026, 12, 1, 12, 0, tzinfo=UTC))
    monkeypatch.setattr(schedule, "_script_matches_category", lambda script, category: True)
    client = TestClient(app)
    repos = app.dependency_overrides[get_repos]()
    event = _event()
    event["script"] = {"kind": "ai"}
    client.post("/api/schedule/events", json=event)
    session_id = uuid4()
    session = SimpleNamespace(
        id=session_id,
        status="ok",
        overall=80.0,
        created_at=datetime(2026, 12, 2, 22, 30, tzinfo=UTC),
        audio_duration_s=600.0,
        script_id=None,
        script_kind="free",
        script_snapshot="A speech about sports training and teams.",
    )
    monkeypatch.setattr(repos.sessions, "get_session", lambda user_id, sid: session)

    response = client.post("/api/schedule/auto-complete", json={"session_id": str(session_id)})

    assert response.status_code == 200
    assert response.json() == {"matched": False}


def test_auto_complete_requires_same_saved_script(monkeypatch):
    monkeypatch.setattr(schedule, "_now", lambda: datetime(2026, 12, 1, 12, 0, tzinfo=UTC))
    monkeypatch.setattr(schedule, "_script_matches_category", lambda script, category: True)
    client = TestClient(app)
    repos = app.dependency_overrides[get_repos]()
    event = _event()
    event["script"] = {"kind": "saved", "script_id": str(uuid4()), "title": "Scheduled"}
    client.post("/api/schedule/events", json=event)
    session_id = uuid4()
    session = SimpleNamespace(
        id=session_id,
        status="ok",
        overall=80.0,
        created_at=datetime(2026, 12, 2, 22, 30, tzinfo=UTC),
        audio_duration_s=600.0,
        script_id=uuid4(),
        script_kind="saved",
        script_snapshot="A speech about sports training and teams.",
    )
    monkeypatch.setattr(repos.sessions, "get_session", lambda user_id, sid: session)

    response = client.post("/api/schedule/auto-complete", json={"session_id": str(session_id)})

    assert response.status_code == 200
    assert response.json() == {"matched": False}


def test_auto_complete_matches_saved_script_and_type(monkeypatch):
    monkeypatch.setattr(schedule, "_now", lambda: datetime(2026, 12, 1, 12, 0, tzinfo=UTC))
    monkeypatch.setattr(schedule, "_script_matches_category", lambda script, category: True)
    client = TestClient(app)
    repos = app.dependency_overrides[get_repos]()
    script_id = uuid4()
    event = _event()
    event["script"] = {"kind": "saved", "script_id": str(script_id), "title": "Scheduled"}
    event_id = client.post("/api/schedule/events", json=event).json()["id"]
    session_id = uuid4()
    session = SimpleNamespace(
        id=session_id,
        status="ok",
        overall=80.0,
        created_at=datetime(2026, 12, 2, 22, 30, tzinfo=UTC),
        audio_duration_s=600.0,
        script_id=script_id,
        script_kind="saved",
        script_snapshot="A speech about sports training and teams.",
    )
    monkeypatch.setattr(repos.sessions, "get_session", lambda user_id, sid: session)

    response = client.post("/api/schedule/auto-complete", json={"session_id": str(session_id)})

    assert response.status_code == 200
    assert response.json()["matched"] is True
    assert response.json()["event_id"] == event_id


def test_auto_complete_matches_ai_generated_type(monkeypatch):
    monkeypatch.setattr(schedule, "_now", lambda: datetime(2026, 12, 1, 12, 0, tzinfo=UTC))
    monkeypatch.setattr(schedule, "_script_matches_category", lambda script, category: True)
    client = TestClient(app)
    repos = app.dependency_overrides[get_repos]()
    event = _event()
    event["script"] = {"kind": "ai"}
    event_id = client.post("/api/schedule/events", json=event).json()["id"]
    session_id = uuid4()
    session = SimpleNamespace(
        id=session_id,
        status="ok",
        overall=80.0,
        created_at=datetime(2026, 12, 2, 22, 30, tzinfo=UTC),
        audio_duration_s=600.0,
        script_id=None,
        script_kind="ai",
        script_snapshot="A speech about sports training and teams.",
    )
    monkeypatch.setattr(repos.sessions, "get_session", lambda user_id, sid: session)

    response = client.post("/api/schedule/auto-complete", json={"session_id": str(session_id)})

    assert response.status_code == 200
    assert response.json()["matched"] is True
    assert response.json()["event_id"] == event_id


def test_auto_complete_does_not_choose_between_multiple_matches(monkeypatch):
    monkeypatch.setattr(schedule, "_now", lambda: datetime(2026, 12, 1, 12, 0, tzinfo=UTC))
    monkeypatch.setattr(schedule, "_script_matches_category", lambda script, category: True)
    client = TestClient(app)
    repos = app.dependency_overrides[get_repos]()
    client.post("/api/schedule/events", json=_event())
    client.post("/api/schedule/events", json={**_event(), "color": "blue"})
    session_id = uuid4()
    session = SimpleNamespace(
        id=session_id,
        status="ok",
        overall=80.0,
        created_at=datetime(2026, 12, 2, 22, 30, tzinfo=UTC),
        audio_duration_s=600.0,
        script_id=None,
        script_kind="free",
        script_snapshot="A speech about sports training and teams.",
    )
    monkeypatch.setattr(repos.sessions, "get_session", lambda user_id, sid: session)

    response = client.post("/api/schedule/auto-complete", json={"session_id": str(session_id)})

    assert response.status_code == 200
    assert response.json() == {"matched": False, "reason": "ambiguous"}


def test_patch_later_occurrence_of_started_series(monkeypatch):
    clock = {"now": datetime(2026, 11, 28, 12, 0, tzinfo=UTC)}
    monkeypatch.setattr(schedule, "_now", lambda: clock["now"])
    client = TestClient(app)
    event = _event(day="2026-11-29", time="10:00")
    event["recurrence"] = {"kind": "daily", "days": [], "end": {"kind": "never"}}
    event_id = client.post("/api/schedule/events", json=event).json()["id"]

    # The series started on 29/11; a future occurrence must still be editable.
    clock["now"] = datetime(2026, 12, 5, 12, 0, tzinfo=UTC)
    patched = client.patch(
        f"/api/schedule/events/{event_id}/occurrences/2026-12-10",
        json={"note": "Later"},
    )
    assert patched.status_code == 200
    events = patched.json()["events"]
    assert [row["date"] for row in events] == ["2026-11-29", "2026-12-10"]
    assert events[1]["note"] == "Later"


def test_patch_first_occurrence_of_series_keeps_stamps(monkeypatch):
    clock = {"now": datetime(2026, 11, 28, 12, 0, tzinfo=UTC)}
    monkeypatch.setattr(schedule, "_now", lambda: clock["now"])
    client = TestClient(app)
    event = _event(day="2026-12-02", time="10:00")
    event["recurrence"] = {"kind": "daily", "days": [], "end": {"kind": "never"}}
    created = client.post("/api/schedule/events", json=event).json()

    clock["now"] = datetime(2026, 11, 29, 12, 0, tzinfo=UTC)
    patched = client.patch(
        f"/api/schedule/events/{created['id']}/occurrences/2026-12-02",
        json={"note": "First"},
    )
    assert patched.status_code == 200, patched.json()
    row = patched.json()["events"][0]
    assert row["note"] == "First"
    # A details edit must not touch schedule_set_at.
    assert row["schedule_set_at"] == created["schedule_set_at"]
    assert row["details_edited_at"] is not None


def test_patch_one_off_event_can_clear_length(monkeypatch):
    fixed = datetime(2026, 11, 28, 12, 0, tzinfo=UTC)
    monkeypatch.setattr(schedule, "_now", lambda: fixed)
    client = TestClient(app)
    event_id = client.post("/api/schedule/events", json=_event()).json()["id"]

    patched = client.patch(
        f"/api/schedule/events/{event_id}/occurrences/2026-12-02",
        json={"duration_min": None},
    )
    assert patched.status_code == 200, patched.json()
    assert patched.json()["events"][0]["duration_min"] is None


def test_delete_returns_empty_204(monkeypatch):
    fixed = datetime(2026, 11, 28, 12, 0, tzinfo=UTC)
    monkeypatch.setattr(schedule, "_now", lambda: fixed)
    client = TestClient(app)
    event_id = client.post("/api/schedule/events", json=_event()).json()["id"]

    deleted = client.delete(f"/api/schedule/events/{event_id}/occurrences/2026-12-02")
    assert deleted.status_code == 204
    assert deleted.content == b""


def _run_reminders(client):
    return client.post(
        "/internal/schedule/reminders/run",
        headers={"X-Cron-Secret": "correct-secret"},
    )


def test_reminder_not_sent_again_after_splitting_series(monkeypatch):
    monkeypatch.setattr(schedule.settings, "schedule_cron_secret", "correct-secret")
    clock = {"now": datetime(2026, 12, 1, 12, 0, tzinfo=UTC)}
    monkeypatch.setattr(schedule, "_now", lambda: clock["now"])
    auth = app.dependency_overrides[get_auth]()
    monkeypatch.setattr(auth, "email_for_user", lambda user_id: "reminder@example.com")
    sent = []
    monkeypatch.setattr(mailer, "send_reminder", lambda to, occ, name: sent.append(to))
    client = TestClient(app)
    event = _event()
    event["recurrence"] = {"kind": "daily", "days": [], "end": {"kind": "never"}}
    created = client.post("/api/schedule/events", json=event)
    assert created.status_code == 201
    event_id = created.json()["id"]

    clock["now"] = datetime(2026, 12, 3, 21, 30, tzinfo=UTC)
    first = _run_reminders(client)
    assert first.status_code == 200 and first.json()["sent"] == 1
    clock["now"] = datetime(2026, 12, 3, 21, 31, tzinfo=UTC)
    patched = client.patch(
        f"/api/schedule/events/{event_id}/occurrences/2026-12-03", json={"note": "x"}
    )
    assert patched.status_code == 200, patched.json()
    assert len(patched.json()["events"]) == 2
    second = _run_reminders(client)
    assert second.status_code == 200 and second.json()["sent"] == 0
    assert sent == ["reminder@example.com"]


def test_schedule_reminder_sends_for_all_day_event(monkeypatch):
    monkeypatch.setattr(schedule.settings, "schedule_cron_secret", "correct-secret")
    clock = {"now": datetime(2026, 12, 1, 12, 0, tzinfo=UTC)}
    monkeypatch.setattr(schedule, "_now", lambda: clock["now"])
    sent = []
    auth = app.dependency_overrides[get_auth]()
    monkeypatch.setattr(auth, "email_for_user", lambda user_id: "reminder@example.com")
    monkeypatch.setattr(mailer, "send_reminder", lambda to, occ, name: sent.append(occ["day"]))
    client = TestClient(app)
    event = _event(time=None)
    event["all_day"] = True
    assert client.post("/api/schedule/events", json=event).status_code == 201

    # The all-day reminder is at 08:00, after the 00:00 start, and must still be sent.
    clock["now"] = datetime(2026, 12, 2, 8, 2, tzinfo=UTC)
    response = _run_reminders(client)

    assert response.json() == {"sent": 1, "skipped": 0, "failed": 0}
    assert [day.isoformat() for day in sent] == ["2026-12-02"]


def test_schedule_reminder_profile_error_does_not_send_or_claim(monkeypatch):
    monkeypatch.setattr(schedule.settings, "schedule_cron_secret", "correct-secret")
    clock = {"now": datetime(2026, 12, 2, 12, 0, tzinfo=UTC)}
    monkeypatch.setattr(schedule, "_now", lambda: clock["now"])
    sent = []
    auth = app.dependency_overrides[get_auth]()
    monkeypatch.setattr(auth, "email_for_user", lambda user_id: "reminder@example.com")
    monkeypatch.setattr(mailer, "send_reminder", lambda to, occ, name: sent.append(to))
    repos = app.dependency_overrides[get_repos]()
    client = TestClient(app)
    assert client.post("/api/schedule/events", json=_event()).status_code == 201
    clock["now"] = datetime(2026, 12, 2, 21, 31, tzinfo=UTC)

    def broken_profile(user_id):
        raise StorageError("profile unavailable")

    real_get_profile = repos.profiles.get_profile
    monkeypatch.setattr(repos.profiles, "get_profile", broken_profile)
    failed_run = _run_reminders(client)
    assert failed_run.json() == {"sent": 0, "skipped": 0, "failed": 0}
    assert sent == []

    # Nothing was claimed, so the next run inside the grace window still sends once.
    monkeypatch.setattr(repos.profiles, "get_profile", real_get_profile)
    clock["now"] = datetime(2026, 12, 2, 21, 36, tzinfo=UTC)
    assert _run_reminders(client).json()["sent"] == 1
    assert sent == ["reminder@example.com"]


def test_schedule_reminder_honors_preference_set_by_profile_api(monkeypatch):
    monkeypatch.setattr(schedule.settings, "schedule_cron_secret", "correct-secret")
    monkeypatch.setattr(schedule, "_now", lambda: datetime(2026, 12, 2, 12, 0, tzinfo=UTC))
    repos = app.dependency_overrides[get_repos]()
    repos.profiles.upsert_profile(
        TEST_USER_ID, ProfileUpsert(target_accent="american", display_name="Test")
    )
    sent = []
    monkeypatch.setattr(mailer, "send_reminder", lambda to, occ, name: sent.append(to))
    client = TestClient(app)
    assert (
        client.patch("/api/profile", json={"preferences": {"email_reminders": False}}).status_code
        == 200
    )
    assert client.post("/api/schedule/events", json=_event()).status_code == 201
    monkeypatch.setattr(schedule, "_now", lambda: datetime(2026, 12, 2, 21, 31, tzinfo=UTC))
    response = client.post(
        "/internal/schedule/reminders/run", headers={"X-Cron-Secret": "correct-secret"}
    )
    assert response.json() == {"sent": 0, "skipped": 0, "failed": 0}
    assert sent == []

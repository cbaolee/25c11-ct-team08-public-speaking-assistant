import logging
from uuid import UUID

import httpx
import pytest
from fastapi.testclient import TestClient

from src.app.config import settings
from src.app.constants import CONSTANTS
from src.app.db.factory import get_repos
from src.app.db.models import StorageError
from src.app.deps import CurrentUser, get_current_user
from src.app.main import app
from src.app.routes.feedback import get_feedback_transport
from tests.conftest import TEST_USER_ID


@pytest.fixture
def setup_feedback(monkeypatch):
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(204)

    app.dependency_overrides[get_feedback_transport] = lambda: httpx.MockTransport(handler)
    monkeypatch.setattr(
        settings, "feedback_discord_webhook_url", "https://discord.com/api/webhooks/1/test-token"
    )
    monkeypatch.setattr(settings, "app_env", "prod")
    return TestClient(app), calls


def body():
    return {
        "message": "private report",
        "context": {
            "screen": "home",
            "app_version": "1",
            "lang": "en",
            "ua": "test",
            "sent_at": "2026-12-02T10:00:00.000Z",
        },
    }


@pytest.mark.parametrize(
    "change,field,reason",
    [
        ({"message": "  "}, "message", "empty"),
        ({"message": "x" * 1001}, "message", "too_long"),
        ({"email": "x"}, "email", "extra_forbidden"),
        ({"session_id": "bad"}, "session_id", "uuid_parsing"),
        ({"context": None}, "context", "model_type"),
    ],
)
def test_validation(setup_feedback, change, field, reason):
    client, calls = setup_feedback
    response = client.post("/api/feedback", json={**body(), **change})
    assert response.status_code == 422
    assert response.json()["fields"][field] == reason
    assert client.post("/api/feedback", json=body()).status_code == 200
    assert len(calls) == 1


def test_nested_validation(setup_feedback):
    client, _ = setup_feedback
    data = body()
    data["context"]["unknown"] = 1
    data["context"]["screen"] = "Home"
    fields = client.post("/api/feedback", json=data).json()["fields"]
    assert fields["context.unknown"] == "extra_forbidden"
    assert fields["context.screen"] == "string_pattern_mismatch"
    del data["context"]
    assert client.post("/api/feedback", json=data).json()["fields"]["context"] == "missing"


def test_delivery_idempotency_and_cooldown(setup_feedback):
    client, calls = setup_feedback
    headers = {"Idempotency-Key": "feedback-key-123"}
    first = client.post("/api/feedback", json=body(), headers=headers)
    assert first.status_code == 200 and first.json() == {"ok": True}
    assert b'"parse":[]' in calls[0].content and b"email" not in calls[0].content
    second = client.post("/api/feedback", json=body(), headers=headers)
    assert second.headers["Idempotent-Replayed"] == "true" and len(calls) == 1
    assert (
        client.post(
            "/api/feedback", json={**body(), "message": "different"}, headers=headers
        ).json()["error_code"]
        == "idempotency_key_reused"
    )
    blocked = client.post("/api/feedback", json=body())
    assert blocked.status_code == 429
    assert 1 <= blocked.json()["retry_after_s"] <= CONSTANTS["feedback"]["send_cooldown_s"]


@pytest.mark.parametrize("status", [200, 400, 429, 500])
def test_discord_status(setup_feedback, status):
    client, _ = setup_feedback
    app.dependency_overrides[get_feedback_transport] = lambda: httpx.MockTransport(
        lambda request: httpx.Response(status)
    )
    response = client.post("/api/feedback", json=body())
    assert response.status_code == (200 if status == 200 else 503)


@pytest.mark.parametrize("exception,status", [(httpx.ConnectError, 503), (httpx.ReadTimeout, 504)])
def test_discord_errors(setup_feedback, exception, status):
    client, _ = setup_feedback

    def handler(request):
        raise exception("secret", request=request)

    app.dependency_overrides[get_feedback_transport] = lambda: httpx.MockTransport(handler)
    assert client.post("/api/feedback", json=body()).status_code == status


def test_missing_webhook(setup_feedback, monkeypatch):
    client, calls = setup_feedback
    monkeypatch.setattr(settings, "feedback_discord_webhook_url", "")
    monkeypatch.setattr(settings, "app_env", "dev")
    assert client.post("/api/feedback", json=body()).json() == {"ok": True, "delivered": False}
    app.dependency_overrides[get_repos]().rate_limits.reset()
    monkeypatch.setattr(settings, "app_env", "prod")
    assert client.post("/api/feedback", json=body()).json()["error_code"] == "feedback_unconfigured"
    app.dependency_overrides[get_repos]().rate_limits.reset()
    monkeypatch.setattr(settings, "feedback_discord_webhook_url", "https://evil.com/x")
    assert client.post("/api/feedback", json=body()).status_code == 503
    assert not calls


def test_global_and_hourly(setup_feedback, monkeypatch):
    client, _ = setup_feedback
    monkeypatch.setitem(CONSTANTS["feedback"], "global_per_minute", 1)
    assert client.post("/api/feedback", json=body()).status_code == 200
    app.dependency_overrides[get_current_user] = lambda: CurrentUser(
        id=UUID(int=2), email="other@example.com"
    )
    assert client.post("/api/feedback", json=body()).status_code == 429
    app.dependency_overrides[get_repos]().rate_limits.reset()
    monkeypatch.setitem(CONSTANTS["feedback"], "global_per_minute", 20)
    monkeypatch.setitem(CONSTANTS["feedback"], "sends_per_hour", 1)
    assert client.post("/api/feedback", json=body()).status_code == 200
    monkeypatch.setattr(
        app.dependency_overrides[get_repos]().rate_limits,
        "hit",
        lambda bucket, *args: False if bucket == "feedback_hour" else True,
    )
    assert client.post("/api/feedback", json=body()).status_code == 429


def test_fail_open_and_logs(setup_feedback, monkeypatch, caplog):
    client, _ = setup_feedback

    def fail(*args):
        raise StorageError("secret")

    monkeypatch.setattr(app.dependency_overrides[get_repos]().rate_limits, "hit", fail)
    with caplog.at_level(logging.DEBUG):
        assert client.post("/api/feedback", json=body()).status_code == 200
        app.dependency_overrides[get_feedback_transport] = lambda: httpx.MockTransport(
            lambda request: httpx.Response(500)
        )
        assert client.post("/api/feedback", json=body()).status_code == 503
        monkeypatch.setattr(settings, "feedback_discord_webhook_url", "")
        monkeypatch.setattr(settings, "app_env", "dev")
        assert client.post("/api/feedback", json=body()).status_code == 200
    for record in caplog.records:
        assert all(
            secret not in record.getMessage()
            for secret in ("private report", "test-token", str(TEST_USER_ID))
        )


def test_requires_auth(setup_feedback):
    client, _ = setup_feedback
    del app.dependency_overrides[get_current_user]
    assert client.post("/api/feedback", json=body()).status_code == 401

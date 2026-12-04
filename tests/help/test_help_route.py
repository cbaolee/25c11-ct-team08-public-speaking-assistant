"""POST /api/help/chat and GET /api/help/quota: scope gate, quota, fallback answers."""

import json
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from src.app.constants import CONSTANTS
from src.app.db.factory import get_repos
from src.app.deps import get_current_user
from src.app.help import route
from src.app.help.kb import HelpIndex, load_kb
from src.app.help.llm import HelpLlmUnavailableError, get_help_llm
from src.app.main import app
from tests.conftest import TEST_USER_ID

CFG = CONSTANTS["help"]
IN_SCOPE = "How do I change my password?"


class FakeLlm:
    def __init__(self, answer=None, error=False):
        self.calls = []
        self.answer = answer or {
            "out_of_scope": False,
            "reply": "Open Settings and choose {{t:settings.password}}.",
            "actions": ["open_settings:password", "open_mars"],
        }
        self.error = error

    def __call__(self, messages):
        self.calls.append(messages)
        if self.error:
            raise HelpLlmUnavailableError("down")
        return self.answer if isinstance(self.answer, str) else json.dumps(self.answer)


@pytest.fixture
def llm():
    fake = FakeLlm()
    app.dependency_overrides[get_help_llm] = lambda: fake
    app.dependency_overrides[route.get_index] = lambda: HelpIndex(load_kb(), None)
    return fake


@pytest.fixture
def client(llm):
    return TestClient(app)


def _send(client, message=IN_SCOPE, **extra):
    return client.post("/api/help/chat", json={"message": message, "timezone": "UTC", **extra})


def _use_quota(n):
    repos = app.dependency_overrides[get_repos]()
    key = route.day_key(TEST_USER_ID, route.local_day("UTC"))
    for _ in range(n):
        repos.rate_limits.hit(route.DAY_BUCKET, key, CFG["messages_per_day"], route.DAY_WINDOW_S)


def test_in_scope_question_reaches_the_llm_and_uses_one_message(client, llm):
    body = _send(client).json()
    assert body["kind"] == "answer"
    assert body["reply"] == "Open Settings and choose {{t:settings.password}}."
    assert body["actions"] == ["open_settings:password"]  # unknown id dropped
    assert body["quota_left"] == CFG["messages_per_day"] - 1
    messages = llm.calls[0]
    assert messages[0]["role"] == "system"
    assert "[change_password]" in messages[1]["content"]
    assert messages[-1] == {"role": "user", "content": IN_SCOPE}


def test_out_of_scope_question_never_reaches_the_llm(client, llm):
    body = _send(client, "What is the capital of France?").json()
    assert body == {
        "kind": "out_of_scope",
        "reply": CFG["out_of_scope_reply"],
        "actions": [],
        "quota_left": CFG["messages_per_day"],
    }
    assert llm.calls == []


def test_no_quota_gives_the_fallback_answer_without_the_llm(client, llm):
    _use_quota(CFG["messages_per_day"])
    body = _send(client).json()
    assert body["kind"] == "quota"
    assert body["notice"] == CFG["quota_reply"]
    assert body["reply"].startswith("Open Settings and choose {{t:settings.password}}")
    assert body["actions"] == ["open_settings:password"]
    assert body["quota_left"] == 0
    assert llm.calls == []


def test_no_quota_and_out_of_scope_gives_the_out_of_scope_reply(client, llm):
    _use_quota(CFG["messages_per_day"])
    body = _send(client, "Tell me a joke about bitcoin").json()
    assert body["kind"] == "out_of_scope"
    assert body["quota_left"] == 0


def test_provider_error_gives_the_fallback_answer_and_uses_no_quota(client, llm):
    llm.error = True
    body = _send(client).json()
    assert body["kind"] == "fallback"
    assert body["notice"] == CFG["unavailable_reply"]
    assert "{{t:settings.password}}" in body["reply"]
    assert body["quota_left"] == CFG["messages_per_day"]


def test_llm_out_of_scope_flag_gives_the_out_of_scope_reply(client, llm):
    llm.answer = {"out_of_scope": True, "reply": "", "actions": []}
    body = _send(client).json()
    assert body["kind"] == "out_of_scope"
    assert body["reply"] == CFG["out_of_scope_reply"]
    assert body["quota_left"] == CFG["messages_per_day"] - 1  # the LLM was called


def test_broken_json_gives_the_out_of_scope_reply(client, llm):
    llm.answer = "Sure! Here is how"
    assert _send(client).json()["kind"] == "out_of_scope"


@pytest.mark.parametrize(
    ("message", "code"),
    [("   ", "message_empty"), ("x" * (CFG["message_max_chars"] + 1), "message_too_long")],
)
def test_message_length_is_checked(client, llm, message, code):
    response = _send(client, message)
    assert response.status_code == 422
    assert response.json()["error_code"] == code
    assert llm.calls == []


def test_bad_body_is_rejected(client):
    response = client.post("/api/help/chat", json={"message": "hi", "role": "admin"})
    assert response.status_code == 422


def test_messages_per_minute_limit(client, llm):
    for _ in range(CFG["messages_per_minute"]):
        assert _send(client, "What is the capital of France?").status_code == 200
    response = _send(client, "What is the capital of France?")
    assert response.status_code == 429
    assert response.json()["error_code"] == "rate_limited"
    assert int(response.headers["Retry-After"]) >= 1


def test_history_is_cut_to_the_last_turns(client, llm):
    history = [{"role": "user" if i % 2 else "assistant", "text": f"m{i}"} for i in range(20)]
    history[-1]["text"] = "y" * 3000
    _send(client, history=history)
    sent = llm.calls[0][2:-1]
    assert len(sent) == CFG["history_turns"]
    assert sent[-1]["content"] == "y" * CFG["history_message_max_chars"]
    assert sent[0]["content"] == f"m{20 - CFG['history_turns']}"


def test_progress_question_sends_the_users_latest_sessions(client, llm):
    _send(client, "How did I do last time?")
    context = llm.calls[0][1]["content"]
    assert "USER DATA" in context
    assert '"newest_sessions_first": []' in context


def test_usage_question_sends_no_user_data(client, llm):
    _send(client)
    assert "USER DATA" not in llm.calls[0][1]["content"]


def test_quota_endpoint(client):
    _use_quota(3)
    body = client.get("/api/help/quota", params={"timezone": "UTC"}).json()
    per_day = CFG["messages_per_day"]
    assert body == {"quota_left": per_day - 3, "messages_per_day": per_day}


def test_local_day_uses_the_user_time_zone():
    late = datetime(2026, 12, 4, 20, 0, tzinfo=UTC)
    assert route.local_day("Asia/Ho_Chi_Minh", late).isoformat() == "2026-12-05"
    assert route.local_day("America/New_York", late).isoformat() == "2026-12-04"
    assert route.local_day("Not/AZone", late).isoformat() == "2026-12-04"
    assert route.local_day(None, late).isoformat() == "2026-12-04"


def test_chat_needs_a_logged_in_user():
    app.dependency_overrides.pop(get_current_user, None)
    assert TestClient(app).post("/api/help/chat", json={"message": "hi"}).status_code == 401


def test_reply_with_a_made_up_key_gives_the_fallback_answer(client, llm):
    llm.answer = {"out_of_scope": False, "reply": "Press {{t:nav.rocket}}.", "actions": []}
    body = _send(client).json()
    assert body["kind"] == "fallback"
    assert body["reply"].startswith("Open Settings and choose {{t:settings.password}}")
    assert "notice" not in body


def test_reply_naming_the_provider_gives_the_out_of_scope_reply(client, llm):
    llm.answer = {"out_of_scope": False, "reply": "I am a Groq model.", "actions": []}
    assert _send(client).json()["reply"] == CFG["out_of_scope_reply"]

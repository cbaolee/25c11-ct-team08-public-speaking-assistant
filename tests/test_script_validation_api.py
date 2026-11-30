import json
import logging

import httpx
import pytest
from fastapi.testclient import TestClient

from src.app import main
from src.app.config import Settings, max_script_words
from src.app.deps import get_current_user
from src.app.key_pool import KeyPool
from src.app.rate_limit import SlidingWindowLimiter
from src.text_processing.moderation import ContentModerator
from src.text_processing.script_validation import (
    OpenAIModerationClient,
    ScriptValidationService,
    ScriptValidator,
    ValidationCache,
)


@pytest.fixture
def api(monkeypatch):
    calls = []

    def handler(request):
        calls.append(request)
        items = json.loads(request.content)["input"]
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "flagged": item == "Good morning.",
                        "categories": {"violence": item == "Good morning."},
                    }
                    for item in items
                ]
            },
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    openai = OpenAIModerationClient(KeyPool("openai", ["test"], cooldown_s=60), "test", client, 7)
    validator = ScriptValidator(ContentModerator(), openai, None)
    service = ScriptValidationService(
        validator, ValidationCache(10, 60), openai_model="test", guard_model="guard"
    )
    monkeypatch.setattr(main, "_script_validation_service", service)
    monkeypatch.setattr(main, "_script_validation_limiter", SlidingWindowLimiter(30, 600))
    return TestClient(main.app), calls, validator


def post(client, text, source="my_script"):
    return client.post("/api/scripts/validate", json={"text": text, "source": source})


def test_auth_and_input(api):
    client, _, _ = api
    main.app.dependency_overrides.pop(get_current_user)
    assert post(client, "Hello world.").status_code == 401


def test_validation_and_source(api):
    client, _, _ = api
    assert post(client, " ").json()["error_code"] == "script_empty"
    assert post(client, "word " * (max_script_words + 1)).json()["error_code"] == "script_too_long"
    assert post(client, "Hello world.", "unknown").status_code == 422


def test_cache_and_offsets(api):
    client, calls, _ = api
    first = post(client, "Hello world.")
    assert first.status_code == 200 and first.json()["status"] == "pass"
    assert first.json()["cached"] is False
    assert post(client, "Hello world.").json()["cached"] is True
    assert len(calls) == 1
    post(client, "Hello world!")
    assert len(calls) == 2
    text = "Hello world.\n\nGood morning."
    result = post(client, text).json()
    finding = next(f for f in result["findings"] if f["kind"] == "unsafe")
    assert result["status"] == "blocked"
    assert (finding["start"], finding["end"]) == (text.index("Good morning."), len(text))


def test_unavailable_and_guard_fallback(api, monkeypatch):
    client, _, validator = api
    validator.openai = None
    calls = []
    validate = validator.validate

    def counted(text):
        calls.append(text)
        return validate(text)

    monkeypatch.setattr(validator, "validate", counted)
    for _ in range(2):
        result = post(client, "Hello world.").json()
        assert result["status"] == "pass_basic" and result["cached"] is False
    assert len(calls) == 2

    class Guard:
        def classify_layer2_chunk(self, text):
            return True, []

    validator.llama_guard = Guard()
    assert post(client, "Hello world.").json()["status"] == "pass"
    assert post(client, "Hello world.").json()["cached"] is True


def test_exception_and_limit(api, monkeypatch, caplog):
    client, _, validator = api

    def broken(text):
        raise RuntimeError(text)

    monkeypatch.setattr(validator, "validate", broken)
    with caplog.at_level(logging.ERROR):
        response = post(client, "Private script text.")
    assert response.status_code == 503
    assert response.json()["error_code"] == "script_validation_unavailable"
    assert "Private script text." not in caplog.text
    monkeypatch.setattr(main, "_script_validation_limiter", SlidingWindowLimiter(2, 600))
    post(client, "Hello world.")
    post(client, "Hello world.")
    assert post(client, "Hello world.").json()["error_code"] == "rate_limited"


def test_settings_keys():
    assert Settings(_env_file=None, openai_api_keys="a, b,,c").openai_api_keys == ["a", "b", "c"]


@pytest.mark.parametrize(
    "text",
    [
        "Teh runing goverment",
        "Xin ch\u00e0o c\u00e1c b\u1ea1n.",
        "La vie est belle.",
        "Zdzis\u0142aw Przyby\u0142a.",
    ],
)
def test_language_does_not_block(api, text):
    client, _, _ = api
    result = post(client, text).json()
    assert result["status"] == "pass"
    assert result["findings"] == []
    assert result["checks"]["language"] == "ok"

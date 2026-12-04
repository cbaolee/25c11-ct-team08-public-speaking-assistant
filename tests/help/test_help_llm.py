"""The Groq call of the Help Assistant: model, limits, no SDK retries, errors as one exception."""

from types import SimpleNamespace

import pytest

from src.app.constants import CONSTANTS
from src.app.help import llm
from src.app.key_pool import KeyPool
from src.text_processing.groq_pool import PooledGroqClient


class FakeGroq:
    """Stands in for groq.Groq: records with_options and create calls."""

    created: list[dict] = []
    options: list[dict] = []

    def __init__(self, api_key):
        self.api_key = api_key
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    def with_options(self, **kwargs):
        FakeGroq.options.append(kwargs)
        return self

    def _create(self, **kwargs):
        if kwargs["messages"][0]["content"] == "boom":
            raise RuntimeError("provider down")
        FakeGroq.created.append({"api_key": self.api_key, **kwargs})
        message = SimpleNamespace(content='{"out_of_scope": false, "reply": "Hi", "actions": []}')
        return SimpleNamespace(choices=[SimpleNamespace(message=message)])


@pytest.fixture
def fake_groq(monkeypatch):
    FakeGroq.created, FakeGroq.options = [], []
    pooled = PooledGroqClient(KeyPool("groq", ["k1"]), FakeGroq)
    monkeypatch.setattr(llm, "make_groq_client", lambda: pooled)
    monkeypatch.setattr(llm, "_client", None)
    monkeypatch.setattr(llm.settings, "help_model", "help-model-x")
    return FakeGroq


def test_ask_groq_sends_the_help_model_and_limits_without_retries(fake_groq):
    raw = llm.ask_groq([{"role": "user", "content": "How do I record?"}])
    assert raw.startswith('{"out_of_scope": false')
    call = fake_groq.created[0]
    cfg = CONSTANTS["help"]
    assert call["api_key"] == "k1"
    assert call["model"] == "help-model-x"
    assert call["max_completion_tokens"] == cfg["max_completion_tokens"]
    assert call["timeout"] == cfg["timeout_s"]
    assert call["response_format"] == {"type": "json_object"}
    assert fake_groq.options == [{"max_retries": 0}]


def test_provider_error_becomes_help_llm_unavailable(fake_groq):
    with pytest.raises(llm.HelpLlmUnavailableError):
        llm.ask_groq([{"role": "user", "content": "boom"}])


def test_no_keys_is_help_llm_unavailable(monkeypatch):
    monkeypatch.setattr(llm, "make_groq_client", lambda: None)
    monkeypatch.setattr(llm, "_client", None)
    with pytest.raises(llm.HelpLlmUnavailableError):
        llm.ask_groq([{"role": "user", "content": "hi"}])

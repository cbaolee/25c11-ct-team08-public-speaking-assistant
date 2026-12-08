"""One Groq call of the Help Assistant (model HELP_MODEL, default [help] help_model).

It uses the pooled client of GROQ_API_KEYS (key rotation, quota counted per model) with SDK retries
off, so one call never waits longer than [help] timeout_s.
"""

from collections.abc import Callable

from src.app.config import settings
from src.app.constants import CONSTANTS
from src.text_processing.groq_pool import PooledGroqClient, make_groq_client

AskLlm = Callable[[list[dict[str, str]]], str]


class HelpLlmUnavailableError(Exception):
    """No key, a provider error or a timeout: the route answers with the Fallback Answer."""


_client: PooledGroqClient | None = None


def _single_attempt_client() -> PooledGroqClient:
    global _client
    if _client is None:
        pooled = make_groq_client()
        if pooled is None:
            raise HelpLlmUnavailableError("no Groq key or SDK")
        _client = PooledGroqClient(
            pooled.pool, lambda api_key: pooled.client_for(api_key).with_options(max_retries=0)
        )
    return _client


def ask_groq(messages: list[dict[str, str]]) -> str:
    """The raw text of the reply; HelpLlmUnavailableError on any failure."""
    config = CONSTANTS["help"]
    try:
        response = _single_attempt_client().chat.completions.create(
            model=settings.help_model,
            messages=messages,
            temperature=config["temperature"],
            max_completion_tokens=config["max_completion_tokens"],
            reasoning_effort=config["reasoning_effort"],
            response_format={"type": "json_object"},
            timeout=config["timeout_s"],
        )
        return response.choices[0].message.content or ""
    except HelpLlmUnavailableError:
        raise
    except Exception as err:
        raise HelpLlmUnavailableError(type(err).__name__) from err


def get_help_llm() -> AskLlm:
    """FastAPI dependency; tests replace it with a fake."""
    return ask_groq

import asyncio
import json
from datetime import UTC, datetime
from types import SimpleNamespace

import httpx
import pytest

from src.app.feedback.discord import (
    build_payload,
    clean_text,
    escape_markdown,
    fit,
    post_webhook,
    user_ref,
    valid_webhook_url,
)


def report(**changes):
    context = SimpleNamespace(
        where=None, screen="home", app_version="1", lang="", ua="", sent_at=datetime.now(UTC)
    )
    return SimpleNamespace(
        message=changes.get("message", "hello"),
        context=context,
        session_id=changes.get("session_id"),
        script_title=changes.get("script_title"),
    )


def test_clean_and_escape():
    assert clean_text("  a\r\nb\rc\x00\x0b\t\n ") == "a\nb\nc"
    for char in "\\*_~`|><[]":
        assert escape_markdown(char) == "\\" + char
    assert escape_markdown("# head\n  - item\n+ item\n1. item") == (
        "\\# head\n  \\- item\n\\+ item\n1\\. item"
    )
    assert escape_markdown("https://example.com/a_b") == "<https://example.com/a_b>"
    assert escape_markdown("[x](https://e.com)") == r"\[x\](<https://e.com)>"


def test_fit_and_payload():
    assert fit("short", 20) == "short"
    for raw in ("*" * 10000, "https://example.com/" + "a" * 10000):
        value = fit(raw, 100)
        assert len(value) <= 100 and value.endswith("…")
        assert not value.endswith("\\…")
        assert "<http" not in value or ">" in value
    item = report(message="@everyone " + "x" * 10000, script_title="x" * 10000)
    item.context.where = "x" * 10000
    item.context.ua = "x" * 10000
    payload = build_payload(item, user_id="private-id", received_at=datetime.now(UTC))
    embed = payload["embeds"][0]
    assert payload["allowed_mentions"] == {"parse": []}
    assert len(embed["description"]) <= 4096
    assert all(len(f["value"]) <= 1024 for f in embed["fields"])
    assert (
        len(embed["title"])
        + len(embed["description"])
        + sum(len(f["name"]) + len(f["value"]) for f in embed["fields"])
        <= 6000
    )
    assert "private-id" not in json.dumps(payload)
    assert len(user_ref("private-id")) == 12
    assert next(f for f in embed["fields"] if f["name"] == "Lang")["value"] == "—"
    assert "Session ID" not in [f["name"] for f in embed["fields"]]


@pytest.mark.parametrize(
    "url,valid",
    [
        ("", False),
        ("https://discord.com/api/webhooks/", False),
        ("https://discord.com/api/webhooks/1/x", True),
        ("https://discordapp.com/api/webhooks/x", True),
        ("https://evil.com/api/webhooks/x", False),
    ],
)
def test_url(url, valid):
    assert valid_webhook_url(url) is valid


@pytest.mark.parametrize(
    "status,outcome",
    [
        (200, "delivered"),
        (204, "delivered"),
        (400, "unavailable"),
        (429, "unavailable"),
        (500, "unavailable"),
    ],
)
def test_post(status, outcome):
    def handler(request):
        assert request.url.params["wait"] == "true"
        assert json.loads(request.content) == {"a": 1}
        return httpx.Response(status, json={"code": 42})

    result = asyncio.run(
        post_webhook(
            "https://discord.com/api/webhooks/1/x",
            {"a": 1},
            timeout_s=1,
            transport=httpx.MockTransport(handler),
        )
    )
    assert result.outcome == outcome
    if outcome == "unavailable":
        assert (result.status, result.discord_code) == (status, 42)


@pytest.mark.parametrize(
    "exception,outcome", [(httpx.ReadTimeout, "timeout"), (httpx.ConnectError, "unavailable")]
)
def test_network_error(exception, outcome):
    def handler(request):
        raise exception("secret", request=request)

    assert (
        asyncio.run(
            post_webhook(
                "https://discord.com/api/webhooks/1/x",
                {},
                timeout_s=1,
                transport=httpx.MockTransport(handler),
            )
        ).outcome
        == outcome
    )

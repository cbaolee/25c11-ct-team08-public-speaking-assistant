"""Build and deliver Discord feedback without exposing webhook secrets."""

import hashlib
import logging
import re
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

import httpx

EMBED_TITLE_MAX = 256
EMBED_DESCRIPTION_MAX = 4096
EMBED_FIELDS_MAX = 25
FIELD_NAME_MAX = 256
FIELD_VALUE_MAX = 1024
EMBED_TOTAL_MAX = 6000
USERNAME = "Voxora Feedback"
WEBHOOK_PREFIXES = ("https://discord.com/api/webhooks/", "https://discordapp.com/api/webhooks/")
ELLIPSIS = "…"
EMPTY = "—"
_URL = re.compile(r"https?://[^\s<>]+")
_SPECIAL = re.compile(r"[\\*_~`|><\[\]]")
_LINE = re.compile(r"(?m)^(\s*)([#\-+]|\d+\.)")


class _WebhookFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        return "/api/webhooks/" not in record.getMessage()


for _logger_name in ("httpx", "httpcore"):
    _logger = logging.getLogger(_logger_name)
    if not any(type(item).__name__ == "_WebhookFilter" for item in _logger.filters):
        _logger.addFilter(_WebhookFilter())


def clean_text(text: str) -> str:
    return re.sub(
        r"[\x00-\x08\x0b-\x1f\x7f]", "", text.replace("\r\n", "\n").replace("\r", "\n")
    ).strip()


def escape_markdown(text: str) -> str:
    def escape(part: str) -> str:
        part = _SPECIAL.sub(lambda m: "\\" + m.group(), part)
        return _LINE.sub(
            lambda m: (
                m.group(1)
                + (m.group(2)[:-1] + "\\." if m.group(2).endswith(".") else "\\" + m.group(2))
            ),
            part,
        )

    pieces = []
    last = 0
    for match in _URL.finditer(text):
        pieces.append(escape(text[last : match.start()]))
        pieces.append("<" + match.group() + ">")
        last = match.end()
    pieces.append(escape(text[last:]))
    return "".join(pieces)


def fit(raw: str, limit: int) -> str:
    escaped = escape_markdown(raw)
    if len(escaped) <= limit:
        return escaped
    for end in range(min(len(raw), limit - 1), -1, -1):
        value = escape_markdown(raw[:end].rstrip()) + ELLIPSIS
        if len(value) <= limit:
            return value
    return ELLIPSIS


def user_ref(user_id) -> str:
    return hashlib.sha256(str(user_id).encode()).hexdigest()[:12]


def valid_webhook_url(url: str) -> bool:
    return any(url.startswith(prefix) and len(url) > len(prefix) for prefix in WEBHOOK_PREFIXES)


def build_payload(report, *, user_id, received_at: datetime) -> dict:
    context = report.context
    fields = []

    def add(name, value, inline):
        fields.append(
            {
                "name": name,
                "value": fit(str(value), FIELD_VALUE_MAX) if value else EMPTY,
                "inline": inline,
            }
        )

    if context.where:
        add("Where", context.where, False)
    add("Screen", context.screen, True)
    add("App version", context.app_version, True)
    add("Lang", context.lang, True)
    add("User agent", context.ua, False)
    add("Sent at (client)", context.sent_at.isoformat(), True)
    add("Received at (server)", received_at.isoformat(), True)
    add("User ref", user_ref(user_id), True)
    if report.session_id:
        add("Session ID", report.session_id, True)
    if report.script_title:
        add("Script title", report.script_title, False)
    title = "Bug report"
    remaining = EMBED_TOTAL_MAX - len(title) - sum(len(f["name"]) + len(f["value"]) for f in fields)
    # In synthetic inputs, field values alone can exceed Discord's total limit.
    if remaining < 1:
        for field in reversed(fields):
            excess = 1 - remaining
            if excess <= 0:
                break
            old = field["value"]
            new_limit = max(1, len(old) - excess)
            field["value"] = fit(old, new_limit)
            remaining += len(old) - len(field["value"])
    description = fit(report.message, min(EMBED_DESCRIPTION_MAX, remaining))
    embed = {
        "title": title,
        "description": description,
        "timestamp": received_at.isoformat(),
        "fields": fields,
    }
    return {"username": USERNAME, "allowed_mentions": {"parse": []}, "embeds": [embed]}


@dataclass(frozen=True)
class DeliveryResult:
    outcome: Literal["delivered", "timeout", "unavailable"]
    status: int | None = None
    discord_code: int | None = None


async def post_webhook(
    url: str, payload: dict, *, timeout_s: float, transport: httpx.AsyncBaseTransport | None = None
) -> DeliveryResult:
    try:
        async with httpx.AsyncClient(
            timeout=timeout_s, transport=transport, trust_env=False, follow_redirects=False
        ) as client:
            response = await client.post(url, params={"wait": "true"}, json=payload)
    except httpx.TimeoutException:
        return DeliveryResult("timeout")
    except httpx.HTTPError:
        return DeliveryResult("unavailable")
    if response.is_success:
        return DeliveryResult("delivered")
    try:
        body = response.json()
        code = body.get("code") if isinstance(body, dict) else None
        if type(code) is not int:
            code = None
    except ValueError:
        code = None
    return DeliveryResult("unavailable", response.status_code, code)

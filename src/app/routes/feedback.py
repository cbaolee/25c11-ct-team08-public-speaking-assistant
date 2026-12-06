"""Accept authenticated problem reports and send them to Discord."""

import hashlib
import logging
from datetime import UTC, datetime
from typing import Annotated, Any
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator
from pydantic_core import PydanticCustomError

from src.app.config import settings
from src.app.constants import CONSTANTS
from src.app.db.factory import Repos, get_repos
from src.app.db.models import StorageError
from src.app.deps import CurrentUser, get_current_user
from src.app.feedback.discord import build_payload, clean_text, post_webhook, valid_webhook_url
from src.app.write_safety import idempotent_write

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/feedback")
_invalid_logged = False
_missing_logged = False


def _error(status: int, code: str, message: str, **extra: Any) -> JSONResponse:
    return JSONResponse(
        status_code=status, content={"error_code": code, "message": message, **extra}
    )


class FeedbackContext(BaseModel):
    model_config = ConfigDict(extra="forbid")
    screen: str = Field(min_length=1, max_length=32, pattern=r"^[a-z_]+$")
    where: str | None = Field(default=None, max_length=120)
    app_version: str = Field(max_length=32)
    lang: str = Field(max_length=35)
    ua: str = Field(max_length=160)
    sent_at: datetime

    @field_validator("where", mode="before")
    @classmethod
    def clean_where(cls, value):
        return (clean_text(value) or None) if isinstance(value, str) else value


class FeedbackPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str
    context: FeedbackContext
    session_id: UUID | None = None
    script_title: str | None = Field(default=None, max_length=200)

    @field_validator("message")
    @classmethod
    def clean_message(cls, value):
        value = clean_text(value)
        limits = CONSTANTS["feedback"]
        if len(value) < limits["message_min_chars"]:
            raise PydanticCustomError("empty", "Message is empty")
        if len(value) > limits["message_max_chars"]:
            raise PydanticCustomError("too_long", "Message is too long")
        return value

    @field_validator("script_title", mode="before")
    @classmethod
    def clean_title(cls, value):
        return (clean_text(value) or None) if isinstance(value, str) else value


def get_feedback_transport() -> httpx.AsyncBaseTransport | None:
    return None


def _check_limits(repos: Repos, user_id) -> int | None:
    config = CONSTANTS["feedback"]
    user_key = hashlib.sha256(str(user_id).encode()).hexdigest()
    global_key = hashlib.sha256(b"feedback:all").hexdigest()
    layers = (
        ("feedback_cooldown", user_key, 1, config["send_cooldown_s"]),
        ("feedback_hour", user_key, config["sends_per_hour"], 3600),
        ("feedback_global", global_key, config["global_per_minute"], 60),
    )
    for bucket, key, maximum, window in layers:
        try:
            allowed = repos.rate_limits.hit(bucket, key, maximum, window)
        except StorageError:
            logger.warning("Feedback rate limit counter unavailable; allowing request")
            continue
        if not allowed:
            try:
                return repos.rate_limits.retry_after_s(bucket, key, window)
            except StorageError:
                logger.warning("Feedback rate limit wait unavailable; using whole window")
                return window
    return None


@router.post("", dependencies=[Depends(idempotent_write)])
async def send_feedback(
    request: Request,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
    transport: Annotated[httpx.AsyncBaseTransport | None, Depends(get_feedback_transport)],
):
    global _invalid_logged, _missing_logged
    try:
        body = await request.json()
        report = FeedbackPayload.model_validate(body)
    except (ValueError, ValidationError) as exc:
        fields = {"body": "invalid_json"}
        if isinstance(exc, ValidationError):
            fields = {".".join(map(str, e["loc"])) or "body": e["type"] for e in exc.errors()}
        return _error(422, "validation_failed", "The report is not valid.", fields=fields)
    wait = await run_in_threadpool(_check_limits, repos, user.id)
    if wait is not None:
        response = _error(
            429, "rate_limited", "Too many reports. Try again later.", retry_after_s=wait
        )
        response.headers["Retry-After"] = str(wait)
        return response
    url = settings.feedback_discord_webhook_url.strip()
    if not valid_webhook_url(url):
        if url and not _invalid_logged:
            logger.error("FEEDBACK_DISCORD_WEBHOOK_URL is not a Discord webhook URL")
            _invalid_logged = True
        if settings.app_env == "dev":
            logger.info(
                "feedback not sent (dev, no webhook): screen=%s chars=%d",
                report.context.screen,
                len(report.message),
            )
            return {"ok": True, "delivered": False}
        if not _missing_logged:
            logger.error("FEEDBACK_DISCORD_WEBHOOK_URL is not configured")
            _missing_logged = True
        return _error(503, "feedback_unconfigured", "Feedback delivery is not configured.")
    payload = build_payload(report, user_id=user.id, received_at=datetime.now(UTC))
    result = await post_webhook(
        url, payload, timeout_s=CONSTANTS["feedback"]["delivery_timeout_s"], transport=transport
    )
    if result.outcome == "delivered":
        return {"ok": True}
    if result.outcome == "timeout":
        logger.warning("Discord webhook timed out")
        return _error(504, "feedback_timeout", "Feedback delivery timed out.")
    logger.warning("Discord webhook failed: status=%s code=%s", result.status, result.discord_code)
    return _error(503, "feedback_unavailable", "Feedback delivery is unavailable.")

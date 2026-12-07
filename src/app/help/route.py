"""POST /api/help/chat and GET /api/help/quota: the Help Assistant (ADR-024).

A message goes through five steps; only step 4 spends LLM tokens.
1. Valid: length and messages_per_minute.
2. In scope: its best Help KB match reaches min_score; otherwise the Out Of Scope Reply.
3. Quota left today (messages_per_day, local day of the user); otherwise the quota line and the
   Fallback Answer (the ready answer of the best entry).
4. LLM call with the rules, the top entries and the last chat messages. A provider error or a
   timeout gives the Fallback Answer and uses no quota.
5. Reply check (check.py); a reply that fails it is never shown.
"""

import hashlib
import logging
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from src.app.constants import CONSTANTS
from src.app.db.factory import Repos, get_repos
from src.app.db.models import StorageError
from src.app.deps import CurrentUser, get_current_user
from src.app.help.actions import keep_allowed
from src.app.help.check import check_reply
from src.app.help.kb import HelpIndex, Match, get_help_index
from src.app.help.llm import AskLlm, HelpLlmUnavailableError, get_help_llm
from src.app.help.prompt import build_messages

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/help")

DAY_BUCKET = "help_day"
MINUTE_BUCKET = "help_minute"
# The day is part of the key, so a new day is a new counter; the window only has to outlast
# one local day (a day can be 25 hours long when clocks change).
DAY_WINDOW_S = 2 * 24 * 3600
MAX_ACTIONS = 2
LATEST_SESSIONS = 5

Kind = Literal["answer", "fallback", "quota", "out_of_scope"]


def _cfg() -> dict[str, Any]:
    return CONSTANTS["help"]


class HistoryItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Literal["user", "assistant"]
    text: str = Field(max_length=4000)


class HelpChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str = Field(max_length=4000)
    history: list[HistoryItem] = Field(default_factory=list, max_length=40)
    timezone: str | None = Field(default=None, max_length=64)


def _error(status: int, code: str, message: str, **extra: Any) -> JSONResponse:
    return JSONResponse(
        status_code=status, content={"error_code": code, "message": message, **extra}
    )


def local_day(timezone: str | None, now: datetime | None = None) -> date:
    """Today in the user's time zone (the browser's IANA name); UTC when it is unknown."""
    try:
        zone = ZoneInfo(timezone) if timezone else UTC
    except (ZoneInfoNotFoundError, ValueError):
        zone = UTC
    return (now or datetime.now(UTC)).astimezone(zone).date()


def _hash(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def day_key(user_id, day: date) -> str:
    return _hash(f"help:{user_id}:{day.isoformat()}")


def _quota_used(repos: Repos, key: str) -> int:
    try:
        return repos.rate_limits.hits_in_window(DAY_BUCKET, key, DAY_WINDOW_S)
    except StorageError:
        logger.warning("Help quota counter unavailable; treating today as unused")
        return 0


def _count_message(repos: Repos, key: str) -> None:
    try:
        repos.rate_limits.hit(DAY_BUCKET, key, _cfg()["messages_per_day"], DAY_WINDOW_S)
    except StorageError:
        logger.warning("Help quota counter unavailable; message not counted")


def _minute_wait(repos: Repos, user_id) -> int | None:
    """Seconds to wait when the user sent more than messages_per_minute; None when allowed."""
    key = _hash(f"help:{user_id}")
    try:
        if repos.rate_limits.hit(MINUTE_BUCKET, key, _cfg()["messages_per_minute"], 60):
            return None
        return repos.rate_limits.retry_after_s(MINUTE_BUCKET, key, 60)
    except StorageError:
        logger.warning("Help minute limit unavailable; allowing message")
        return None


def _history(items: list[HistoryItem]) -> list[tuple[str, str]]:
    """The last history_turns messages, each cut to history_message_max_chars."""
    cfg = _cfg()
    keep = items[-cfg["history_turns"] :] if cfg["history_turns"] > 0 else []
    limit = cfg["history_message_max_chars"]
    return [(item.role, item.text.strip()[:limit]) for item in keep if item.text.strip()]


def _round(value: Any) -> Any:
    if isinstance(value, float):
        return round(value, 1)
    if isinstance(value, dict):
        return {k: _round(v) for k, v in value.items()}
    return value


def weekly_report_data(row) -> dict | None:
    """The user's latest Weekly Report as the LLM reads it (ADR-023); None when there is none."""
    if row is None:
        return None
    stats, text = row.stats or {}, row.narrative or {}
    week_end = row.week_start + timedelta(days=6)
    return {
        "week": f"{row.week_start.isoformat()} to {week_end.isoformat()}",
        "basis": row.basis,
        "sessions": stats.get("sessions"),
        "minutes": stats.get("minutes"),
        "average_scores": _round(stats.get("scores")),
        "change_since_previous_report": _round(stats.get("change")),
        "summary": text.get("summary"),
        "went_well": text.get("went_well"),
        "needs_work": text.get("needs_work"),
        "practice_next": [item.get("text") for item in text.get("practice_next") or []],
    }


def _user_data(
    repos: Repos,
    user_id,
    timezone: str | None,
    contexts: frozenset[str] = frozenset({"latest_sessions"}),
) -> dict:
    """The user's own results the matched entries ask for: the newest sessions
    (context latest_sessions) and the latest Weekly Report (context weekly_report)."""
    today = local_day(timezone)
    data: dict[str, Any] = {"today": today.isoformat()}
    if "weekly_report" in contexts:
        data["weekly_report"] = weekly_report_data(repos.weekly.get_latest(user_id))
    if "latest_sessions" not in contexts:
        return data
    rows = repos.sessions.list_sessions(user_id, LATEST_SESSIONS, None)
    sessions = []
    for row in rows:
        day = local_day(timezone, row.created_at)
        sessions.append(
            {
                "date": day.isoformat(),
                "status": row.status,
                "overall": _round(row.overall),
                "parts": _round(row.components),
                "words_per_minute": _round(row.wpm),
                "pitch_range_semitones": _round(row.pitch_range_st),
                "minutes": _round((row.audio_duration_s or 0) / 60),
            }
        )
    data["newest_sessions_first"] = sessions
    return data


def _reply(kind: Kind, reply: str, actions: list[str], quota_left: int, notice: str = "") -> dict:
    body: dict[str, Any] = {
        "kind": kind,
        "reply": reply,
        "actions": actions,
        "quota_left": quota_left,
    }
    if notice:
        body["notice"] = notice
    return body


def _fallback(kind: Kind, best: Match | None, quota_left: int, notice: str) -> dict:
    """The ready answer of the best entry, without the LLM (Fallback Answer)."""
    if best is None:
        return _reply("out_of_scope", _cfg()["out_of_scope_reply"], [], quota_left)
    actions = keep_allowed(list(best.entry.actions), MAX_ACTIONS)
    return _reply(kind, best.entry.body, actions, quota_left, notice)


def get_index() -> HelpIndex:
    """FastAPI dependency; tests replace it with an index over a fake encoder."""
    return get_help_index()


@router.get("/quota")
async def help_quota(
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
    timezone: Annotated[str | None, Query(max_length=64)] = None,
):
    """Messages left today, for the Quota Line when the Help Panel opens."""
    per_day = _cfg()["messages_per_day"]
    used = await run_in_threadpool(_quota_used, repos, day_key(user.id, local_day(timezone)))
    return {"quota_left": max(per_day - used, 0), "messages_per_day": per_day}


@router.post("/chat")
async def help_chat(
    request: Request,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
    ask_llm: Annotated[AskLlm, Depends(get_help_llm)],
):
    cfg = _cfg()
    try:
        body = HelpChatRequest.model_validate(await request.json())
    except (ValueError, ValidationError):
        return _error(422, "validation_failed", "The message is not valid.")
    message = " ".join(body.message.split())
    if not message:
        return _error(422, "message_empty", "Type a question first.")
    if len(message) > cfg["message_max_chars"]:
        return _error(
            422, "message_too_long", "The message is too long.", max_chars=cfg["message_max_chars"]
        )

    # 1. Anti-spam, counted for every message (also those answered without the LLM)
    wait = await run_in_threadpool(_minute_wait, repos, user.id)
    if wait is not None:
        response = _error(
            429, "rate_limited", "Too many messages. Wait a moment.", retry_after_s=wait
        )
        response.headers["Retry-After"] = str(wait)
        return response

    key = day_key(user.id, local_day(body.timezone))
    quota_left = max(cfg["messages_per_day"] - await run_in_threadpool(_quota_used, repos, key), 0)

    # 2. Scope gate: no token is spent on a question the Help KB does not cover
    try:
        index = await run_in_threadpool(get_index)
        matches = await run_in_threadpool(index.search, message, cfg["kb_top_k"])
    except Exception:
        logger.exception("Help KB search failed")
        return _error(503, "help_unavailable", "The assistant is not available right now.")
    best = matches[0] if matches and matches[0].score >= cfg["min_score"] else None
    if best is None:
        return _reply("out_of_scope", cfg["out_of_scope_reply"], [], quota_left)
    in_scope = [m for m in matches if m.score >= cfg["min_score"]]

    # 3. Daily quota: the ready answer, no LLM
    if quota_left <= 0:
        return _fallback("quota", best, 0, cfg["quota_reply"])

    # 4. LLM
    user_data = None
    contexts = frozenset(kind for m in in_scope for kind in m.entry.context)
    if contexts:
        try:
            user_data = await run_in_threadpool(
                _user_data, repos, user.id, body.timezone, contexts
            )
        except StorageError:
            logger.warning("Help: sessions unavailable; answering without the user's numbers")
    messages = build_messages(message, _history(body.history), in_scope, user_data)
    try:
        raw = await run_in_threadpool(ask_llm, messages)
    except HelpLlmUnavailableError as err:
        logger.warning("Help LLM unavailable: %s", err)
        return _fallback("fallback", best, quota_left, cfg["unavailable_reply"])
    await run_in_threadpool(_count_message, repos, key)
    quota_left = max(quota_left - 1, 0)

    # 5. Reply check
    checked = check_reply(raw, {k for entry in index.entries for k in entry.i18n_keys})
    if checked.kind == "out_of_scope":
        logger.info("Help reply rejected: %s", checked.reason)
        return _reply("out_of_scope", cfg["out_of_scope_reply"], [], quota_left)
    if checked.kind == "fallback":
        logger.info("Help reply replaced by the Fallback Answer: %s", checked.reason)
        return _fallback("fallback", best, quota_left, "")
    return _reply("answer", checked.reply, checked.actions, quota_left)

"""Schedule API routes and server-verified check-ins."""

import datetime as dt
import hashlib
import hmac
import logging
from datetime import UTC, datetime, time, timedelta
from typing import Annotated
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, Header, Query
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict

from src.app.auth import AuthProvider, AuthUnavailableError, get_auth
from src.app.config import settings
from src.app.constants import CONSTANTS
from src.app.db.factory import Repos, get_repos
from src.app.db.models import (
    NewScheduleEvent,
    ScheduleEventPatch,
    ScheduleEventRow,
    SessionRow,
    StorageError,
)
from src.app.deps import CurrentUser, get_current_user
from src.app.schedule import mailer, rules
from src.app.write_safety import check_if_match, idempotent_write
from src.text_processing.category_guard import check_category_alignment, split_segments
from src.text_processing.retrieval import SemanticRetriever

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/schedule")
cron_router = APIRouter(prefix="/internal/schedule/reminders")
_cron_secret_missing_logged = False
_PROFILE_UNAVAILABLE = object()

_schedule_config = CONSTANTS["schedule"]
SCHEDULE_CONFIG = _schedule_config
_category_retriever = SemanticRetriever()
_category_max_segments = int(CONSTANTS["script_guard"]["category_guard_max_segments"])


def _now() -> datetime:
    return datetime.now(UTC)


def _error(status_code: int, error_code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"error_code": error_code, "message": message},
    )


class ScriptPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: str
    script_id: UUID | None = None
    title: str | None = None


class RecurrenceEndPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: str
    until: dt.date | None = None
    count: int | None = None


class RecurrencePayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: str
    days: list[int] = []
    end: RecurrenceEndPayload


class ScheduleEventPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    date: dt.date
    time: str | None = None
    all_day: bool
    timezone: str
    duration_min: int | None = None
    category: str
    color: str
    script: ScriptPayload
    note: str = ""
    recurrence: RecurrencePayload


class ScheduleEventPatchPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    date: dt.date | None = None
    time: str | None = None
    all_day: bool | None = None
    timezone: str | None = None
    duration_min: int | None = None
    category: str | None = None
    color: str | None = None
    script: ScriptPayload | None = None
    note: str | None = None
    recurrence: RecurrencePayload | None = None


class CheckinPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    event_id: UUID
    day: dt.date


class CompletePayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    session_id: UUID


def _valid_timezone(value: str) -> bool:
    try:
        ZoneInfo(value)
        return True
    except (ZoneInfoNotFoundError, ValueError):
        return False


def _parse_time(value: str | None) -> time | None:
    if value is None:
        return None
    return time.fromisoformat(value)


def _nested_event(row: ScheduleEventRow) -> dict:
    script = (
        {"kind": "saved", "script_id": row.script_id, "title": row.script_title}
        if row.script_kind == "saved"
        else {"kind": row.script_kind}
    )
    recurrence_end = (
        {"kind": "never"}
        if row.end_kind == "never"
        else {"kind": "until", "until": row.end_until}
        if row.end_kind == "until"
        else {"kind": "count", "count": row.end_count}
    )
    return {
        "id": str(row.id),
        "date": row.start_date.isoformat(),
        "time": None if row.all_day else row.start_time.isoformat(timespec="minutes"),
        "all_day": row.all_day,
        "timezone": row.timezone,
        "duration_min": row.duration_min,
        "category": row.category,
        "color": row.color,
        "script": script,
        "note": row.note,
        "recurrence": {
            "kind": row.repeat_kind,
            "days": row.repeat_days,
            "end": recurrence_end,
        },
        "version": row.version,
        "schedule_set_at": row.schedule_set_at.isoformat(),
        "details_edited_at": row.details_edited_at.isoformat()
        if row.details_edited_at is not None
        else None,
    }


def _from_payload(
    payload: ScheduleEventPayload,
    schedule_set_at: datetime | None = None,
) -> NewScheduleEvent:
    script = payload.script
    recurrence = payload.recurrence
    end = recurrence.end
    return NewScheduleEvent(
        start_date=payload.date,
        all_day=payload.all_day,
        start_time=None if payload.all_day else _parse_time(payload.time),
        timezone=payload.timezone,
        duration_min=payload.duration_min,
        category=payload.category,
        color=payload.color,
        script_kind=script.kind,
        script_id=script.script_id,
        script_title=script.title,
        note=payload.note,
        repeat_kind=recurrence.kind,
        repeat_days=recurrence.days if recurrence.kind == "custom" else [],
        end_kind=end.kind,
        end_until=end.until,
        end_count=end.count,
        schedule_set_at=schedule_set_at,
    )


def _row_payload(row: ScheduleEventRow) -> dict:
    data = _nested_event(row)
    data["id"] = row.id
    data["schedule_set_at"] = row.schedule_set_at
    data["details_edited_at"] = row.details_edited_at
    return data


def _count_before(event: ScheduleEventRow, day: dt.date) -> int:
    count = 0
    for occ in rules.expand_occurrences([event], event.start_date, day - timedelta(days=1)):
        if occ["day"] < day:
            count += 1
    return count


def _occurrence(event: ScheduleEventRow, day: dt.date) -> dict | None:
    return next(
        (occ for occ in rules.expand_occurrences([event], day, day) if occ["day"] == day),
        None,
    )


def _script_matches_category(script: str, category: str) -> bool:
    if category == "any":
        return True
    result = check_category_alignment(
        selected_category=category,
        segments=split_segments(script, [], max_segments=_category_max_segments),
        whole_text=script,
        retriever=_category_retriever,
        allow_llm=False,
    )
    return (
        result.reason == "safe"
        and result.selected_score is not None
        and result.best_other_score is not None
        and result.selected_score >= result.best_other_score
    )


async def _session_matches_event(session: SessionRow, event: ScheduleEventRow) -> bool:
    if event.script_kind == "saved":
        if session.script_kind != "saved" or session.script_id != event.script_id:
            return False
    elif session.script_kind != event.script_kind:
        return False
    if event.duration_min is not None and (
        session.audio_duration_s is None or session.audio_duration_s < event.duration_min * 60
    ):
        return False
    if event.category != "any" and not await run_in_threadpool(
        _script_matches_category, session.script_snapshot, event.category
    ):
        return False
    return True


def _previous_day(day: dt.date) -> dt.date:
    return day - timedelta(days=1)


def _rate_limit_key(user_id: UUID) -> str:
    return hashlib.sha256(str(user_id).encode()).hexdigest()


async def _allowed(repos: Repos, user_id: UUID) -> bool:
    def hit() -> bool:
        try:
            return repos.rate_limits.hit(
                "schedule_write",
                _rate_limit_key(user_id),
                SCHEDULE_CONFIG["writes_per_window"],
                SCHEDULE_CONFIG["window_s"],
            )
        except StorageError:
            logger.warning("Schedule rate limit counter unavailable; allowing the write")
            return True

    return await run_in_threadpool(hit)


@router.get("")
async def list_schedule(
    from_: Annotated[dt.date, Query(alias="from")],
    to: Annotated[dt.date, Query(alias="to")],
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    if to < from_ or (to - from_).days > SCHEDULE_CONFIG["range_max_days"]:
        return _error(
            422,
            "validation_failed",
            "The schedule range is invalid.",
        )
    try:
        events = await run_in_threadpool(repos.schedule.list_events, user.id, to)
        checkins = await run_in_threadpool(repos.schedule.list_checkins, user.id, from_, to)
        reminders = await run_in_threadpool(repos.schedule.list_reminders, user.id, from_, to)
    except StorageError:
        return _error(503, "storage_unavailable", "The schedule could not be loaded.")

    visible = []
    for event in events:
        until = rules.series_until(event)
        if until is None or until >= from_:
            visible.append(_nested_event(event))
    return {
        "events": visible,
        "checkins": [row.model_dump(mode="json") for row in checkins],
        "reminders": [row.model_dump(mode="json") for row in reminders],
    }


@router.post("/events", status_code=201, dependencies=[Depends(idempotent_write)])
async def create_event(
    payload: ScheduleEventPayload,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    if not await _allowed(repos, user.id):
        return _error(429, "rate_limited", "Too many schedule changes.")
    if not _valid_timezone(payload.timezone):
        return JSONResponse(
            status_code=422,
            content={
                "error_code": "validation_failed",
                "message": "The event could not be validated.",
                "fields": {"timezone": "invalid"},
            },
        )
    now = _now()
    fields = rules.validate_event(payload.model_dump(mode="python"), now)
    if fields:
        return JSONResponse(
            status_code=422,
            content={
                "error_code": "validation_failed",
                "message": "The event could not be validated.",
                "fields": fields,
            },
        )
    try:
        count = await run_in_threadpool(repos.schedule.count_events, user.id)
    except StorageError:
        return _error(503, "storage_unavailable", "The schedule could not be checked.")
    if count >= SCHEDULE_CONFIG["max_events_per_user"]:
        return _error(409, "schedule_limit", "You have reached the schedule event limit.")
    try:
        row = await run_in_threadpool(
            repos.schedule.create_event,
            user.id,
            _from_payload(payload, schedule_set_at=now),
        )
    except (StorageError, ValueError):
        return _error(503, "storage_unavailable", "The event could not be created.")
    return _nested_event(row)


@router.patch("/events/{event_id}/occurrences/{day}", dependencies=[Depends(idempotent_write)])
async def patch_occurrence(
    event_id: UUID,
    day: dt.date,
    payload: ScheduleEventPatchPayload,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
    if_match: Annotated[str | None, Header(alias="If-Match")] = None,
):
    if not await _allowed(repos, user.id):
        return _error(429, "rate_limited", "Too many schedule changes.")
    try:
        event = await run_in_threadpool(repos.schedule.get_event, user.id, event_id)
    except StorageError:
        return _error(503, "storage_unavailable", "The schedule could not be loaded.")
    if event is None or _occurrence(event, day) is None:
        return _error(404, "event_not_found", "The schedule event was not found.")
    conflict = check_if_match(if_match, event.version, _nested_event(event))
    if conflict is not None:
        return conflict
    if payload.timezone is not None and not _valid_timezone(payload.timezone):
        return JSONResponse(
            status_code=422,
            content={
                "error_code": "validation_failed",
                "message": "The event could not be validated.",
                "fields": {"timezone": "invalid"},
            },
        )

    now = _now()
    occ = _occurrence(event, day)
    sent_fields = payload.model_fields_set
    schedule_changed = bool(sent_fields & {"date", "time", "all_day", "timezone", "recurrence"})
    details_changed = bool(sent_fields & {"duration_min", "category", "color", "script", "note"})
    if schedule_changed and not rules.can_edit_schedule(occ, now):
        return _error(403, "schedule_locked", "The schedule timing is locked.")
    if details_changed and not rules.can_edit_details(occ, now):
        return _error(403, "details_locked", "The schedule details are locked.")

    old = _nested_event(event)
    # Validate against the edited occurrence day, not the series start: a series that
    # began in the past must still allow edits of its future occurrences.
    old["date"] = day.isoformat()
    merged = {**old, **payload.model_dump(exclude_unset=True)}
    merged_payload = ScheduleEventPayload.model_validate(
        {
            "date": merged["date"],
            "time": merged["time"],
            "all_day": merged["all_day"],
            "timezone": merged["timezone"],
            "duration_min": merged["duration_min"],
            "category": merged["category"],
            "color": merged["color"],
            "script": merged["script"],
            "note": merged["note"],
            "recurrence": merged["recurrence"],
        }
    )
    fields = rules.validate_event(merged_payload.model_dump(mode="python"), now)
    if fields:
        return JSONResponse(
            status_code=422,
            content={
                "error_code": "validation_failed",
                "message": "The event could not be validated.",
                "fields": fields,
            },
        )

    # Only stamp what changed: a None here would overwrite the stored value (exclude_unset).
    stamps = {}
    if schedule_changed:
        stamps["schedule_set_at"] = now
    if details_changed:
        stamps["details_edited_at"] = now
    if event.repeat_kind == "none" or _count_before(event, day) == 0:
        # A one-off event, or the first session of a series, is changed whole.
        try:
            updated = await run_in_threadpool(
                repos.schedule.update_event,
                user.id,
                event_id,
                ScheduleEventPatch.model_validate(
                    {
                        **_split_patch_payload(payload, merged_payload),
                        **stamps,
                    }
                ),
            )
        except StorageError:
            return _error(503, "storage_unavailable", "The event could not be updated.")
        if updated is None:
            return _error(404, "event_not_found", "The schedule event was not found.")
        return {"events": [_nested_event(updated)]}

    new_payload = merged_payload.model_copy(update={"date": payload.date or day})
    new_event = _from_payload(
        new_payload,
        schedule_set_at=now if schedule_changed else event.schedule_set_at,
    )
    if new_event.end_kind == "count":
        new_event.end_count = rules.remaining_count(event, day)
    try:
        rows = await run_in_threadpool(
            repos.schedule.split_event,
            user.id,
            event_id,
            _previous_day(day),
            new_event,
        )
    except StorageError:
        return _error(503, "storage_unavailable", "The event could not be split.")
    if not rows:
        return _error(404, "event_not_found", "The schedule event was not found.")
    return {"events": [_nested_event(row) for row in rows]}


def _split_patch_payload(payload: ScheduleEventPatchPayload, merged: ScheduleEventPayload) -> dict:
    return {
        "start_date": merged.date,
        "all_day": merged.all_day,
        "start_time": None if merged.all_day else _parse_time(merged.time),
        "timezone": merged.timezone,
        "duration_min": merged.duration_min,
        "category": merged.category,
        "color": merged.color,
        "script_kind": merged.script.kind,
        "script_id": merged.script.script_id,
        "script_title": merged.script.title,
        "note": merged.note,
        "repeat_kind": merged.recurrence.kind,
        "repeat_days": merged.recurrence.days if merged.recurrence.kind == "custom" else [],
        "end_kind": merged.recurrence.end.kind,
        "end_until": merged.recurrence.end.until,
        "end_count": merged.recurrence.end.count,
    }


@router.delete(
    "/events/{event_id}/occurrences/{day}",
    status_code=204,
    dependencies=[Depends(idempotent_write)],
)
async def delete_occurrence(
    event_id: UUID,
    day: dt.date,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    if not await _allowed(repos, user.id):
        return _error(429, "rate_limited", "Too many schedule changes.")
    try:
        event = await run_in_threadpool(repos.schedule.get_event, user.id, event_id)
    except StorageError:
        return _error(503, "storage_unavailable", "The schedule could not be loaded.")
    if event is None or _occurrence(event, day) is None:
        return _error(404, "event_not_found", "The schedule event was not found.")
    now = _now()
    if not rules.can_edit_details(_occurrence(event, day), now):
        return _error(403, "details_locked", "The schedule details are locked.")
    if event.repeat_kind == "none" or _count_before(event, day) == 0:
        try:
            deleted = await run_in_threadpool(repos.schedule.delete_event, user.id, event_id)
        except StorageError:
            return _error(503, "storage_unavailable", "The event could not be deleted.")
        if not deleted:
            return _error(404, "event_not_found", "The schedule event was not found.")
        return Response(status_code=204)
    try:
        rows = await run_in_threadpool(
            repos.schedule.split_event,
            user.id,
            event_id,
            _previous_day(day),
            None,
        )
    except StorageError:
        return _error(503, "storage_unavailable", "The event could not be cut.")
    if not rows:
        return _error(404, "event_not_found", "The schedule event was not found.")
    return Response(status_code=204)


@router.post("/checkins", dependencies=[Depends(idempotent_write)])
async def checkin(
    payload: CheckinPayload,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    if not await _allowed(repos, user.id):
        return _error(429, "rate_limited", "Too many schedule changes.")
    try:
        event = await run_in_threadpool(repos.schedule.get_event, user.id, payload.event_id)
    except StorageError:
        return _error(503, "storage_unavailable", "The schedule could not be loaded.")
    if event is None:
        return _error(404, "event_not_found", "The schedule event was not found.")
    occ = _occurrence(event, payload.day)
    if occ is None:
        return _error(404, "event_not_found", "The schedule event was not found.")
    now = _now()
    if now < occ["start"]:
        return _error(409, "not_started", "The check-in has not started.")
    if now >= rules.window_closes_at(occ):
        return _error(409, "window_closed", "The check-in window is closed.")
    try:
        row = await run_in_threadpool(
            repos.schedule.upsert_checkin,
            user.id,
            payload.event_id,
            payload.day,
            now,
        )
    except StorageError:
        return _error(503, "storage_unavailable", "The check-in could not be saved.")
    return row.model_dump(mode="json")


@router.post("/checkins/{event_id}/{day}/complete", dependencies=[Depends(idempotent_write)])
async def complete_checkin(
    event_id: UUID,
    day: dt.date,
    payload: CompletePayload,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    if not await _allowed(repos, user.id):
        return _error(429, "rate_limited", "Too many schedule changes.")
    try:
        checkin_row = await run_in_threadpool(repos.schedule.get_checkin, user.id, event_id, day)
    except StorageError:
        return _error(503, "storage_unavailable", "The check-in could not be loaded.")
    if checkin_row is None:
        return _error(409, "not_checked_in", "Check in before completing a session.")
    if checkin_row.done_at is not None:
        return checkin_row.model_dump(mode="json")
    try:
        session = await run_in_threadpool(repos.sessions.get_session, user.id, payload.session_id)
    except StorageError:
        return _error(503, "storage_unavailable", "The session could not be loaded.")
    if session is None:
        return _error(404, "session_not_found", "The session was not found.")
    if session.status != "ok" or session.overall is None:
        return _error(
            422,
            "session_not_scorable",
            "The session is not a scorable completed practice.",
        )
    if session.created_at <= checkin_row.checkin_at:
        return _error(
            422,
            "session_not_scorable",
            "The session was not created after the check-in.",
        )
    try:
        event = await run_in_threadpool(repos.schedule.get_event, user.id, event_id)
    except StorageError:
        return _error(503, "storage_unavailable", "The schedule event could not be loaded.")
    if event is None or not await _session_matches_event(session, event):
        return _error(
            422,
            "session_not_scorable",
            "The practice does not match the scheduled category, duration, or script type.",
        )
    try:
        done = await run_in_threadpool(
            repos.schedule.mark_done,
            user.id,
            event_id,
            day,
            payload.session_id,
            _now(),
        )
    except StorageError:
        return _error(503, "storage_unavailable", "The completion could not be saved.")
    if done is None:
        return _error(409, "not_checked_in", "Check in before completing a session.")
    return done.model_dump(mode="json")


@router.post("/auto-complete", dependencies=[Depends(idempotent_write)])
async def auto_complete(
    payload: CompletePayload,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    if not await _allowed(repos, user.id):
        return _error(429, "rate_limited", "Too many schedule changes.")
    try:
        session = await run_in_threadpool(repos.sessions.get_session, user.id, payload.session_id)
    except StorageError:
        return _error(503, "storage_unavailable", "The session could not be loaded.")
    if session is None:
        return _error(404, "session_not_found", "The session was not found.")
    if session.status != "ok" or session.overall is None:
        return _error(
            422,
            "session_not_scorable",
            "The session is not a scorable completed practice.",
        )

    latest_day = session.created_at.date() + timedelta(days=1)
    try:
        events = await run_in_threadpool(repos.schedule.list_events, user.id, latest_day)
    except StorageError:
        return _error(503, "storage_unavailable", "The schedule could not be loaded.")

    candidates: list[tuple[ScheduleEventRow, dt.date, dict]] = []
    for event in events:
        occ_day = session.created_at.astimezone(ZoneInfo(event.timezone)).date()
        occ = _occurrence(event, occ_day)
        if (
            occ is None
            or not rules.can_check_in(occ, session.created_at)
            or not await _session_matches_event(session, event)
        ):
            continue
        try:
            checkin = await run_in_threadpool(
                repos.schedule.get_checkin, user.id, event.id, occ_day
            )
        except StorageError:
            return _error(503, "storage_unavailable", "The schedule could not be loaded.")
        if checkin is not None and checkin.done_at is not None:
            if checkin.session_id == session.id:
                return {
                    "matched": True,
                    "event_id": str(event.id),
                    "day": occ_day.isoformat(),
                    "done_at": checkin.done_at.isoformat(),
                }
            continue
        candidates.append((event, occ_day, occ))

    if not candidates:
        return {"matched": False}
    if len(candidates) > 1:
        return {"matched": False, "reason": "ambiguous"}

    event, occ_day, occ = candidates[0]
    try:
        await run_in_threadpool(
            repos.schedule.upsert_checkin,
            user.id,
            event.id,
            occ_day,
            occ["start"],
        )
        done = await run_in_threadpool(
            repos.schedule.mark_done,
            user.id,
            event.id,
            occ_day,
            session.id,
            session.created_at,
        )
    except StorageError:
        return _error(503, "storage_unavailable", "The completion could not be saved.")
    if done is None:
        return _error(409, "not_checked_in", "The schedule occurrence could not be completed.")
    if done.session_id != session.id:
        return {"matched": False}
    return {
        "matched": True,
        "event_id": str(event.id),
        "day": occ_day.isoformat(),
        "done_at": done.done_at.isoformat() if done.done_at else None,
    }


@cron_router.post("/run")
async def run_schedule_reminders(
    repos: Annotated[Repos, Depends(get_repos)],
    auth: Annotated[AuthProvider, Depends(get_auth)],
    x_cron_secret: Annotated[str | None, Header(alias="X-Cron-Secret")] = None,
):
    global _cron_secret_missing_logged

    expected = settings.schedule_cron_secret
    if not expected:
        if not _cron_secret_missing_logged:
            logger.error("SCHEDULE_CRON_SECRET is not configured")
            _cron_secret_missing_logged = True
        return _error(
            503,
            "cron_unconfigured",
            "The schedule reminder job is not configured.",
        )
    if x_cron_secret is None or not hmac.compare_digest(x_cron_secret, expected):
        return _error(401, "not_authenticated", "The schedule reminder job was not authorized.")

    now = _now()
    grace = timedelta(minutes=SCHEDULE_CONFIG["reminder_grace_min"])
    yesterday = now.date() - timedelta(days=1)
    tomorrow = now.date() + timedelta(days=1)
    sent = 0
    skipped = 0
    failed = 0
    profile_cache: dict[UUID, object | None] = {}

    try:
        candidates = await run_in_threadpool(
            repos.schedule.list_reminder_candidates,
            tomorrow,
        )
    except StorageError:
        logger.warning("Schedule reminder candidates could not be loaded")
        return _error(503, "storage_unavailable", "The reminder job could not load schedule.")

    for event in candidates:
        try:
            until = rules.series_until(event)
        except (KeyError, TypeError, ValueError, ZoneInfoNotFoundError):
            continue
        if until is not None and until < yesterday:
            continue

        try:
            zone = ZoneInfo(event.timezone)
        except (ZoneInfoNotFoundError, ValueError):
            continue
        local_today = now.astimezone(zone).date()
        local_tomorrow = local_today + timedelta(days=1)
        try:
            occurrences = rules.expand_occurrences(
                [event],
                local_today,
                local_tomorrow,
            )
        except (KeyError, TypeError, ValueError, ZoneInfoNotFoundError):
            continue

        for occurrence in occurrences:
            at = rules.reminder_at(occurrence)
            if not (now - grace < at <= now):
                continue
            # An all-day reminder is at 08:00, after its 00:00 start, so it is only too
            # late once the day's check-in window has closed.
            send_before = (
                rules.window_closes_at(occurrence) if occurrence["all_day"] else occurrence["start"]
            )
            if now >= send_before:
                continue

            schedule_set_at = event.schedule_set_at
            if schedule_set_at.tzinfo is None:
                schedule_set_at = schedule_set_at.replace(tzinfo=UTC)
            else:
                schedule_set_at = schedule_set_at.astimezone(UTC)
            if schedule_set_at > at:
                try:
                    claimed = await run_in_threadpool(
                        repos.schedule.claim_reminder,
                        event.id,
                        occurrence["day"],
                        "skipped",
                        now,
                    )
                except StorageError:
                    failed += 1
                    continue
                if claimed:
                    skipped += 1
                continue

            if event.user_id not in profile_cache:
                try:
                    profile_cache[event.user_id] = await run_in_threadpool(
                        repos.profiles.get_profile,
                        event.user_id,
                    )
                except StorageError:
                    profile_cache[event.user_id] = _PROFILE_UNAVAILABLE
            profile = profile_cache[event.user_id]
            # Without the profile we cannot tell if the user turned reminders off, so do
            # not claim: the next run inside the grace window can still send it.
            if profile is _PROFILE_UNAVAILABLE:
                continue
            if profile is not None and profile.preferences.get("email_reminders") is False:
                continue

            try:
                claimed = await run_in_threadpool(
                    repos.schedule.claim_reminder,
                    event.id,
                    occurrence["day"],
                    "failed",
                    now,
                )
            except StorageError:
                failed += 1
                continue
            if not claimed:
                continue

            display_name = profile.display_name if profile is not None else None
            try:
                email = await run_in_threadpool(auth.email_for_user, event.user_id)
            except AuthUnavailableError:
                email = None
            if email is None:
                failed += 1
                continue

            try:
                await run_in_threadpool(
                    mailer.send_reminder,
                    email,
                    occurrence,
                    display_name,
                )
            except mailer.MailError:
                failed += 1
                continue

            try:
                await run_in_threadpool(
                    repos.schedule.set_reminder_status,
                    event.id,
                    occurrence["day"],
                    "sent",
                    now,
                )
            except StorageError:
                logger.warning("Schedule reminder was sent but status could not be updated")
            sent += 1

    logger.info("Schedule reminder run: sent=%d skipped=%d failed=%d", sent, skipped, failed)
    return {"sent": sent, "skipped": skipped, "failed": failed}

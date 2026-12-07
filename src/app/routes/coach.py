"""Authenticated, transient feedback for a saved session."""

import logging
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from src.app.config import settings
from src.app.constants import CONSTANTS
from src.app.db.factory import Repos, get_repos
from src.app.db.models import StorageError
from src.app.deps import CurrentUser, get_current_user
from src.audio_processing.coach_note import CoachNoteCache, generate_coach_note

logger = logging.getLogger(__name__)
router = APIRouter()
cache = CoachNoteCache(CONSTANTS["coach"]["cache_ttl_s"])


def _valid_note(note: object) -> bool:
    return (
        isinstance(note, dict)
        and isinstance(note.get("summary"), str)
        and isinstance(note.get("strengths"), list)
        and all(isinstance(item, str) for item in note["strengths"])
        and isinstance(note.get("focus"), list)
        and all(isinstance(item, str) for item in note["focus"])
        and isinstance(note.get("next_step"), str)
        and note.get("source") in ("cerebras", "rule")
        and len(note) == 5
    )


@router.post("/api/sessions/{session_id}/coach-note")
async def coach_note(
    session_id: str,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    try:
        session_uuid = UUID(session_id)
    except ValueError:
        return JSONResponse(
            status_code=404,
            content={"error_code": "session_not_found", "message": "Session not found."},
        )
    try:
        row = await run_in_threadpool(repos.sessions.get_session, user.id, session_uuid)
    except StorageError:
        return JSONResponse(
            status_code=503,
            content={
                "error_code": "session_storage_unavailable",
                "message": "Session storage unavailable.",
            },
        )
    if row is None:
        return JSONResponse(
            status_code=404,
            content={"error_code": "session_not_found", "message": "Session not found."},
        )
    if row.status not in {"ok", "insufficient_audio"}:
        return JSONResponse(
            status_code=409,
            content={"error_code": "coach_note_unavailable", "message": "Coach note unavailable."},
        )
    if _valid_note(row.coach_note):
        return row.coach_note
    note = cache.get(session_uuid)
    if note is None:
        note = await run_in_threadpool(generate_coach_note, row.result, settings)
        cache.put(session_uuid, note)
        if note["source"] != "rule":
            try:
                written = await run_in_threadpool(
                    repos.sessions.set_coach_note_if_empty, user.id, session_uuid, note
                )
                if not written:
                    stored = await run_in_threadpool(
                        repos.sessions.get_session, user.id, session_uuid
                    )
                    if stored is not None and _valid_note(stored.coach_note):
                        return stored.coach_note
            except StorageError:
                logger.warning("coach_note save failed: session store error")
    return note

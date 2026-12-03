"""Safe writes from the browser outbox: idempotency keys and row versions (issue #148).

Idempotency-Key: the browser sends one random key per write and the same key on every retry.
The first request with a key runs; a repeat gets the stored answer back (header
`Idempotent-Replayed: true`) instead of running again. Keys live 24 hours (0015).

If-Match: a PATCH may send the version of the row the user edited. When the stored row has
moved on, the route answers 409 `version_conflict` with the latest row, and changes nothing.

How the pieces fit:
- `idempotent_write` is a route dependency. It claims the key before the route runs, so it
  can answer a repeat at once (see IdempotentReplay).
- `IdempotencyMiddleware` sees the response the route sent and stores it under the key, or
  forgets the key when the request failed on the server side, so a retry can run.
"""

import hashlib
import json
import logging
import re
from typing import Annotated, Any

from fastapi import Depends, Header, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response

from src.app.db.factory import Repos, get_repos
from src.app.db.models import IdempotencyRecord, StorageError
from src.app.deps import CurrentUser, get_current_user

logger = logging.getLogger(__name__)

IDEMPOTENCY_HEADER = "Idempotency-Key"
REPLAYED_HEADER = "Idempotent-Replayed"
KEY_PATTERN = re.compile(r"^[A-Za-z0-9_-]{8,100}$")  # same check as 0015
_STATE_KEY = "idempotency_pending"


class IdempotentReplay(Exception):  # noqa: N818 - not an error: it carries the early answer
    """Raised by the dependency to answer a request without running the route."""

    def __init__(self, response: Response) -> None:
        self.response = response


def _error(status_code: int, error_code: str, message: str, **extra: Any) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"error_code": error_code, "message": message, **extra},
    )


def request_hash(method: str, path: str, body: bytes) -> str:
    """SHA-256 of what the request asks for, so a key reused for another request is refused."""
    digest = hashlib.sha256()
    for part in (method.upper().encode(), b" ", path.encode(), b"\n", body):
        digest.update(part)
    return digest.hexdigest()


def replay_response(record: IdempotencyRecord) -> Response:
    """The stored answer of a finished request, sent again."""
    headers = {REPLAYED_HEADER: "true"}
    if record.response is None:
        return Response(status_code=record.response_status or 204, headers=headers)
    return JSONResponse(
        status_code=record.response_status or 200, content=record.response, headers=headers
    )


async def idempotent_write(
    request: Request,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
    idempotency_key: Annotated[str | None, Header(alias=IDEMPOTENCY_HEADER)] = None,
) -> None:
    """Route dependency for writes. Without the header the route runs as before."""
    if idempotency_key is None:
        return
    if not KEY_PATTERN.match(idempotency_key):
        raise IdempotentReplay(
            _error(400, "invalid_idempotency_key", "The Idempotency-Key header is not valid.")
        )
    body = await request.body()  # cached by Starlette, the route still reads it
    fingerprint = request_hash(request.method, request.url.path, body)
    try:
        existing = await run_in_threadpool(
            repos.idempotency.claim, user.id, idempotency_key, fingerprint
        )
    except StorageError:
        logger.exception("Could not claim idempotency key")
        raise IdempotentReplay(
            _error(503, "storage_unavailable", "The change could not be saved right now.")
        ) from None
    if existing is None:
        request.state.idempotency_pending = (repos, user.id, idempotency_key)
        return
    if existing.request_hash != fingerprint:
        raise IdempotentReplay(
            _error(
                422,
                "idempotency_key_reused",
                "This Idempotency-Key was already used for another request.",
            )
        )
    if existing.status == "pending":
        response = _error(409, "request_in_progress", "The same change is still being saved.")
        response.headers["Retry-After"] = "1"
        raise IdempotentReplay(response)
    raise IdempotentReplay(replay_response(existing))


def _should_keep(status: int) -> bool:
    """Keep answers that a retry would get again; forget server-side failures and limits."""
    return status < 500 and status != 429


def _parse_body(body: bytes) -> Any:
    if not body:
        return None
    try:
        return json.loads(body)
    except ValueError:
        return None


class IdempotencyMiddleware:
    """Stores the answer of each claimed key once the route has sent it (pure ASGI)."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        state = scope.setdefault("state", {})
        status = 500
        chunks: list[bytes] = []

        async def capture(message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            elif message["type"] == "http.response.body" and _STATE_KEY in state:
                chunks.append(message.get("body", b""))
            await send(message)

        try:
            await self.app(scope, receive, capture)
        except Exception:
            await self._finish(state, 500, b"")
            raise
        await self._finish(state, status, b"".join(chunks))

    @staticmethod
    async def _finish(state: dict, status: int, body: bytes) -> None:
        pending = state.pop(_STATE_KEY, None)
        if pending is None:
            return
        repos, user_id, key = pending
        try:
            if _should_keep(status):
                await run_in_threadpool(
                    repos.idempotency.complete, user_id, key, status, _parse_body(body)
                )
            else:
                await run_in_threadpool(repos.idempotency.release, user_id, key)
        except StorageError:
            # The change itself is done; a retry with this key then waits ("pending") until the
            # key expires, which is safer than running the change twice.
            logger.exception("Could not store the idempotency answer")


def parse_if_match(value: str | None) -> int | None:
    """`If-Match: "3"`, `W/"3"` or `3` -> 3. None when the header is missing.

    Raises ValueError for anything else.
    """
    if value is None:
        return None
    text = value.strip()
    if text.startswith("W/"):
        text = text[2:]
    text = text.strip('"')
    if not text.isdigit():
        raise ValueError("If-Match must be a row version")
    return int(text)


def check_if_match(if_match: str | None, current_version: int, latest: Any) -> JSONResponse | None:
    """None when the write may go on; otherwise the 400 or 409 answer to send.

    The check runs just before the update. Two writes in that short gap can still both pass;
    the idempotency key covers the common case (the same write sent twice).
    """
    try:
        expected = parse_if_match(if_match)
    except ValueError:
        return _error(400, "invalid_if_match", "The If-Match header must be a row version.")
    if expected is None or expected == current_version:
        return None
    return _error(
        409,
        "version_conflict",
        "This item was changed somewhere else.",
        latest=latest,
    )

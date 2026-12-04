"""Weekly Report routes (ADR-023).

POST /internal/weekly-reports/run: the pg_cron job (0017), protected by X-Cron-Secret (the same
    secret as the Schedule reminder job). Each run handles at most batch_size users whose last
    full local week has no report yet.
GET /api/weekly-reports/latest, GET /api/weekly-reports?before=, GET /api/weekly-reports/{week}:
    the user's own reports for the Weekly Card and Past reports.
"""

import hmac
import logging
from datetime import UTC, date, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from src.app.config import settings
from src.app.constants import CONSTANTS
from src.app.db.factory import Repos, get_repos
from src.app.db.models import StorageError
from src.app.deps import CurrentUser, get_current_user
from src.app.weekly import job

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/weekly-reports")
cron_router = APIRouter(prefix="/internal/weekly-reports")
_cron_secret_missing_logged = False


def _cfg() -> dict:
    return CONSTANTS["weekly_report"]


def _now() -> datetime:
    return datetime.now(UTC)


def _error(status_code: int, error_code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code, content={"error_code": error_code, "message": message}
    )


@router.get("/latest")
async def latest_report(
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    try:
        row = await run_in_threadpool(repos.weekly.get_latest, user.id)
    except StorageError:
        return _error(503, "storage_unavailable", "The weekly report could not be loaded.")
    return {"report": job.report_json(row) if row else None}


@router.get("")
async def list_reports(
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
    before: Annotated[date | None, Query()] = None,
):
    limit = _cfg()["page_size"]
    try:
        rows = await run_in_threadpool(repos.weekly.list_reports, user.id, before, limit + 1)
    except StorageError:
        return _error(503, "storage_unavailable", "The weekly reports could not be loaded.")
    page = rows[:limit]
    more = len(rows) > limit
    return {
        "reports": [job.report_json(row) for row in page],
        "next_before": page[-1].week_start.isoformat() if more else None,
    }


@router.get("/{week_start}")
async def one_report(
    week_start: date,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    try:
        row = await run_in_threadpool(repos.weekly.get_report, user.id, week_start)
    except StorageError:
        return _error(503, "storage_unavailable", "The weekly report could not be loaded.")
    if row is None:
        return _error(404, "report_not_found", "The weekly report was not found.")
    return {"report": job.report_json(row)}


def _check_secret(x_cron_secret: str | None) -> JSONResponse | None:
    global _cron_secret_missing_logged

    expected = settings.schedule_cron_secret
    if not expected:
        if not _cron_secret_missing_logged:
            logger.error("SCHEDULE_CRON_SECRET is not configured")
            _cron_secret_missing_logged = True
        return _error(503, "cron_unconfigured", "The weekly report job is not configured.")
    if x_cron_secret is None or not hmac.compare_digest(x_cron_secret, expected):
        return _error(401, "not_authenticated", "The weekly report job was not authorized.")
    return None


@cron_router.post("/run")
async def run_weekly_reports(
    repos: Annotated[Repos, Depends(get_repos)],
    x_cron_secret: Annotated[str | None, Header(alias="X-Cron-Secret")] = None,
):
    refused = _check_secret(x_cron_secret)
    if refused is not None:
        return refused
    cfg = _cfg()
    now = _now()
    try:
        candidates = await run_in_threadpool(
            repos.weekly.list_candidates, cfg["default_timezone"], cfg["batch_size"]
        )
    except StorageError:
        logger.warning("Weekly report candidates could not be loaded")
        return _error(503, "storage_unavailable", "The weekly report job could not load users.")

    created = empty = failed = 0
    for candidate in candidates:
        try:
            result = await run_in_threadpool(job.build_report, repos, candidate, now, settings)
        except StorageError:
            failed += 1
            logger.warning("Weekly report not stored: storage unavailable")
            continue
        except Exception:
            failed += 1
            logger.exception("Weekly report could not be built")
            continue
        if result.row is None:
            continue  # another run stored this week first
        if result.is_empty:
            empty += 1
            continue
        created += 1

    logger.info("Weekly report run: created=%d empty=%d failed=%d", created, empty, failed)
    return {"created": created, "empty": empty, "failed": failed}

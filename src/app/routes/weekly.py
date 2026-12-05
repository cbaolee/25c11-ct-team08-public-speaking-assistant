"""Weekly Report routes (ADR-023).

POST /internal/weekly-reports/run: the pg_cron job (0017), protected by X-Cron-Secret (the same
    secret as the Schedule reminder job). Each run handles at most batch_size users whose last
    full local week has no report yet, and sends the Weekly Report Email to those who turned it
    on (preferences.email_weekly_report). The email goes only with the run that stored the row,
    so it is never sent twice.
GET /api/weekly-reports/latest, GET /api/weekly-reports?before=, GET /api/weekly-reports/{week}:
    the user's own reports for the Report Card and History › Weekly report.
DELETE /api/weekly-reports, DELETE /api/weekly-reports/{week}: delete all or one. The row stays
    with basis "none", so the job never builds that week again.
"""

import hmac
import logging
from datetime import UTC, date, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from src.app.auth import AuthProvider, AuthUnavailableError, get_auth
from src.app.config import settings
from src.app.constants import CONSTANTS
from src.app.db.factory import Repos, get_repos
from src.app.db.models import StorageError, WeeklyReportRow
from src.app.deps import CurrentUser, get_current_user
from src.app.schedule import mailer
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


@router.delete("")
async def delete_all_reports(
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    try:
        count = await run_in_threadpool(repos.weekly.hide_reports, user.id, None)
    except StorageError:
        return _error(503, "storage_unavailable", "The weekly reports could not be deleted.")
    return {"deleted": count}


@router.delete("/{week_start}")
async def delete_report(
    week_start: date,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    try:
        count = await run_in_threadpool(repos.weekly.hide_reports, user.id, week_start)
    except StorageError:
        return _error(503, "storage_unavailable", "The weekly report could not be deleted.")
    if not count:
        return _error(404, "report_not_found", "The weekly report was not found.")
    return {"deleted": count}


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


def send_email(repos: Repos, auth: AuthProvider, row: WeeklyReportRow, now: datetime) -> bool:
    """Send the Weekly Report Email when the user turned it on. True when it was sent."""
    try:
        profile = repos.profiles.get_profile(row.user_id)
    except StorageError:
        logger.warning("Weekly report email skipped: profile unavailable")
        return False
    if profile is None or profile.preferences.get("email_weekly_report") is not True:
        return False
    try:
        email = auth.email_for_user(row.user_id)
    except AuthUnavailableError:
        email = None
    if email is None:
        logger.warning("Weekly report email skipped: no address")
        return False
    try:
        mailer.send_weekly_report(email, job.report_json(row), profile.display_name)
    except mailer.MailError:
        logger.warning("Weekly report email could not be sent")
        return False
    try:
        repos.weekly.set_emailed(row.user_id, row.week_start, now)
    except StorageError:
        logger.warning("Weekly report email was sent but emailed_at could not be saved")
    return True


@cron_router.post("/run")
async def run_weekly_reports(
    repos: Annotated[Repos, Depends(get_repos)],
    auth: Annotated[AuthProvider, Depends(get_auth)],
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

    created = empty = failed = emailed = 0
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
        emailed += await run_in_threadpool(send_email, repos, auth, result.row, now)

    logger.info(
        "Weekly report run: created=%d empty=%d emailed=%d failed=%d",
        created,
        empty,
        emailed,
        failed,
    )
    return {"created": created, "empty": empty, "emailed": emailed, "failed": failed}

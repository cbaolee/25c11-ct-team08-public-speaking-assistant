"""Monthly Report and Overview Report routes (ADR-025).

POST /internal/monthly-reports/run: the pg_cron job (0019), protected by X-Cron-Secret (the same
    secret as the Weekly Report job). Each run handles at most batch_size users whose last full
    local month has no Monthly Report yet, builds their Overview Report too, and sends the Monthly
    Report Email to those who turned on the Report Email Switch (preferences.email_weekly_report).
    The email goes only with the run that stored the row, so it is never sent twice.
GET /api/monthly-reports/latest, GET /api/monthly-reports?before=, GET /api/monthly-reports/{month}:
    the user's own Monthly Reports for the Report Card and History › Monthly report.
DELETE /api/monthly-reports, DELETE /api/monthly-reports/{month}: delete all or one (kept as a
    basis "none" row, like the Weekly Report).
GET /api/overview-report: the user's Overview Report for the Report Card.
"""

import logging
from datetime import UTC, date, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query
from fastapi.concurrency import run_in_threadpool

from src.app.auth import AuthProvider, AuthUnavailableError, get_auth
from src.app.config import settings
from src.app.constants import CONSTANTS
from src.app.db.factory import Repos, get_repos
from src.app.db.models import PeriodReportRow, StorageError
from src.app.deps import CurrentUser, get_current_user
from src.app.routes.weekly import _check_secret, _error
from src.app.schedule import mailer
from src.app.weekly import period

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/monthly-reports")
overview_router = APIRouter(prefix="/api/overview-report")
cron_router = APIRouter(prefix="/internal/monthly-reports")


def _cfg() -> dict:
    return CONSTANTS["monthly_report"]


def _now() -> datetime:
    return datetime.now(UTC)


@router.get("/latest")
async def latest_monthly(
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    try:
        row = await run_in_threadpool(repos.periods.get_latest_monthly, user.id)
    except StorageError:
        return _error(503, "storage_unavailable", "The monthly report could not be loaded.")
    return {"report": period.report_json(row) if row else None}


@router.get("")
async def list_monthly(
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
    before: Annotated[date | None, Query()] = None,
):
    limit = _cfg()["page_size"]
    try:
        rows = await run_in_threadpool(repos.periods.list_monthly, user.id, before, limit + 1)
    except StorageError:
        return _error(503, "storage_unavailable", "The monthly reports could not be loaded.")
    page = rows[:limit]
    more = len(rows) > limit
    return {
        "reports": [period.report_json(row) for row in page],
        "next_before": page[-1].period_start.isoformat() if more else None,
    }


@router.get("/{month_start}")
async def one_monthly(
    month_start: date,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    try:
        row = await run_in_threadpool(repos.periods.get_monthly, user.id, month_start)
    except StorageError:
        return _error(503, "storage_unavailable", "The monthly report could not be loaded.")
    if row is None:
        return _error(404, "report_not_found", "The monthly report was not found.")
    return {"report": period.report_json(row)}


@router.delete("")
async def delete_all_monthly(
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    try:
        count = await run_in_threadpool(repos.periods.hide_monthly, user.id, None)
    except StorageError:
        return _error(503, "storage_unavailable", "The monthly reports could not be deleted.")
    return {"deleted": count}


@router.delete("/{month_start}")
async def delete_monthly(
    month_start: date,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    try:
        count = await run_in_threadpool(repos.periods.hide_monthly, user.id, month_start)
    except StorageError:
        return _error(503, "storage_unavailable", "The monthly report could not be deleted.")
    if not count:
        return _error(404, "report_not_found", "The monthly report was not found.")
    return {"deleted": count}


@overview_router.get("")
async def overview_report(
    user: Annotated[CurrentUser, Depends(get_current_user)],
    repos: Annotated[Repos, Depends(get_repos)],
):
    try:
        row = await run_in_threadpool(repos.periods.get_overview, user.id)
    except StorageError:
        return _error(503, "storage_unavailable", "The overview report could not be loaded.")
    return {"report": period.report_json(row) if row else None}


def send_email(repos: Repos, auth: AuthProvider, row: PeriodReportRow, now: datetime) -> bool:
    """Send the Monthly Report Email when the user turned the Report Email Switch on."""
    try:
        profile = repos.profiles.get_profile(row.user_id)
    except StorageError:
        logger.warning("Monthly report email skipped: profile unavailable")
        return False
    if profile is None or profile.preferences.get("email_weekly_report") is not True:
        return False
    try:
        email = auth.email_for_user(row.user_id)
    except AuthUnavailableError:
        email = None
    if email is None:
        logger.warning("Monthly report email skipped: no address")
        return False
    try:
        mailer.send_monthly_report(email, period.report_json(row), profile.display_name)
    except mailer.MailError:
        logger.warning("Monthly report email could not be sent")
        return False
    try:
        repos.periods.set_monthly_emailed(row.user_id, row.period_start, now)
    except StorageError:
        logger.warning("Monthly report email was sent but emailed_at could not be saved")
    return True


@cron_router.post("/run")
async def run_monthly_reports(
    repos: Annotated[Repos, Depends(get_repos)],
    auth: Annotated[AuthProvider, Depends(get_auth)],
    x_cron_secret: Annotated[str | None, Header(alias="X-Cron-Secret")] = None,
):
    refused = _check_secret(x_cron_secret)
    if refused is not None:
        return refused
    now = _now()
    default_tz = CONSTANTS["weekly_report"]["default_timezone"]
    try:
        candidates = await run_in_threadpool(
            repos.periods.list_monthly_candidates, default_tz, _cfg()["batch_size"]
        )
    except StorageError:
        logger.warning("Monthly report candidates could not be loaded")
        return _error(503, "storage_unavailable", "The monthly report job could not load users.")

    created = empty = overviews = failed = emailed = 0
    for candidate in candidates:
        try:
            result = await run_in_threadpool(period.build_reports, repos, candidate, now, settings)
        except StorageError:
            failed += 1
            logger.warning("Monthly report not stored: storage unavailable")
            continue
        except Exception:
            failed += 1
            logger.exception("Monthly report could not be built")
            continue
        overviews += result.overview is not None
        if result.monthly is None:
            continue  # another run stored this month first
        if result.is_empty:
            empty += 1
            continue
        created += 1
        emailed += await run_in_threadpool(send_email, repos, auth, result.monthly, now)

    logger.info(
        "Monthly report run: created=%d empty=%d overviews=%d emailed=%d failed=%d",
        created,
        empty,
        overviews,
        emailed,
        failed,
    )
    return {
        "created": created,
        "empty": empty,
        "overviews": overviews,
        "emailed": emailed,
        "failed": failed,
    }

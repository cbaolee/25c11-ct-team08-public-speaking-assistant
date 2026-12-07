from datetime import date, datetime
from typing import Any, Protocol
from uuid import UUID

from src.app.db.models import (
    BaselineRow,
    IdempotencyRecord,
    MonthlyCandidate,
    NewBaseline,
    NewPeriodReport,
    NewScheduleEvent,
    NewScript,
    NewSession,
    NewWeeklyReport,
    PeriodReportRow,
    ProfilePatch,
    ProfileRow,
    ProfileUpsert,
    ReminderStatus,
    ScheduleCheckinRow,
    ScheduleEventPatch,
    ScheduleEventRow,
    ScheduleReminderRow,
    ScorePoint,
    ScriptPatch,
    ScriptRow,
    ScriptSummary,
    SessionRow,
    SessionStatsRow,
    SessionSummary,
    WeeklyCandidate,
    WeeklyReportRow,
)


class ProfileRepo(Protocol):
    def get_profile(self, user_id: UUID) -> ProfileRow | None: ...

    def upsert_profile(self, user_id: UUID, data: ProfileUpsert) -> ProfileRow: ...

    def update_profile(self, user_id: UUID, patch: ProfilePatch) -> ProfileRow | None: ...

    def set_consent(self, user_id: UUID, consent_recording: bool) -> ProfileRow | None: ...

    def set_avatar_path(self, user_id: UUID, avatar_path: str | None) -> ProfileRow | None: ...

    def merge_preferences(self, user_id: UUID, patch: dict[str, Any]) -> ProfileRow | None: ...

    def delete_profile(self, user_id: UUID) -> bool: ...


class BaselineRepo(Protocol):
    def get_current_baseline(self, user_id: UUID) -> BaselineRow | None: ...

    def replace_current_baseline(
        self, user_id: UUID, data: NewBaseline
    ) -> tuple[BaselineRow, BaselineRow | None]: ...


class ScriptRepo(Protocol):
    def create_script(self, user_id: UUID, data: NewScript) -> ScriptRow: ...

    def get_script(self, user_id: UUID, script_id: UUID) -> ScriptRow | None: ...

    def find_script_by_hash(self, user_id: UUID, content_hash: str) -> ScriptRow | None: ...

    def find_script_by_title(self, user_id: UUID, title: str) -> ScriptRow | None: ...

    def list_scripts(
        self, user_id: UUID, limit: int, cursor: str | None
    ) -> list[ScriptSummary]: ...

    def count_scripts(self, user_id: UUID) -> int: ...

    def update_script(
        self, user_id: UUID, script_id: UUID, patch: ScriptPatch
    ) -> ScriptRow | None: ...

    def delete_script(self, user_id: UUID, script_id: UUID) -> bool: ...


class SessionRepo(Protocol):
    def create_session(self, user_id: UUID, data: NewSession) -> SessionRow: ...

    def get_session(self, user_id: UUID, session_id: UUID) -> SessionRow | None: ...

    def set_coach_note_if_empty(self, user_id: UUID, session_id: UUID, note: dict) -> bool: ...

    def list_sessions(
        self, user_id: UUID, limit: int, cursor: str | None
    ) -> list[SessionSummary]: ...

    def list_score_history(self, user_id: UUID, limit: int) -> list[ScorePoint]: ...

    # Scored sessions (status "ok") created before `before`, newest first, at most limit
    # (Weekly Report). Compacted sessions are included: they keep components and mistakes.
    def list_scored_before(
        self, user_id: UUID, before: datetime, limit: int
    ) -> list[SessionStatsRow]: ...

    def list_full_beyond(self, user_id: UUID, keep: int) -> list[SessionRow]: ...

    def list_compact_beyond(self, user_id: UUID, keep: int) -> list[SessionRow]: ...

    def save_compact_session(
        self,
        user_id: UUID,
        session_id: UUID,
        summary: dict,
        mistakes: list[dict],
    ) -> bool: ...

    def delete_session(self, user_id: UUID, session_id: UUID) -> bool: ...

    # Every session row of the user, for deleting an account. Returns how many were deleted.
    def delete_user_sessions(self, user_id: UUID) -> int: ...


# Which shard project holds a user's sessions and session files (core project, ADR-012).
class AccountRepo(Protocol):
    # Shard ref: "core" or a shard project's ref (config.ShardProject.ref).
    def get_shard(self, user_id: UUID) -> str | None: ...

    # Keeps the shard already stored for the user, so two first requests agree on one shard.
    def assign_shard(self, user_id: UUID, shard_ref: str) -> str: ...

    # Users per shard ref; shards with no user are missing from the dict.
    def count_by_shard(self) -> dict[str, int]: ...


class RateLimitRepo(Protocol):
    # Count one hit for (bucket, key) and say whether it is allowed: at most max_hits per
    # fixed window of window_s seconds. key is a hash, never an email (0011_auth_rate_limits).
    def hit(self, bucket: str, key: str, max_hits: int, window_s: int) -> bool: ...

    # Seconds until the current window of (bucket, key) ends, from 1 to window_s; window_s when
    # nothing is known about the window. Read only: it never counts a hit.
    def retry_after_s(self, bucket: str, key: str, window_s: int) -> int: ...

    # Hits counted in the current window of (bucket, key); 0 when there is none or it has ended.
    # Read only: it never counts a hit.
    def hits_in_window(self, bucket: str, key: str, window_s: int) -> int: ...


# public.idempotency_keys on the core project (0015). A write sent again with the same key gets
# the first answer back instead of running twice.
class IdempotencyRepo(Protocol):
    # Store (user_id, key) as "pending" and return None when the key is new. When the key is
    # already stored, change nothing and return that row (pending or done).
    def claim(self, user_id: UUID, key: str, request_hash: str) -> IdempotencyRecord | None: ...

    # Keep the answer of a finished request: status becomes "done".
    def complete(self, user_id: UUID, key: str, response_status: int, response: Any) -> None: ...

    # Forget a pending key whose request failed before it changed anything, so a retry runs.
    def release(self, user_id: UUID, key: str) -> None: ...


# Schedule tables on the core project (ADR-016). The repo only stores and reads: the rules
# (window, reminder time, locks) live in src/app/schedule/rules.py and are applied by the route.
class ScheduleRepo(Protocol):
    # Events of the user with start_date <= start_date_to; the route drops ended series.
    def list_events(self, user_id: UUID, start_date_to: date) -> list[ScheduleEventRow]: ...

    # None when the event is missing or belongs to another user.
    def get_event(self, user_id: UUID, event_id: UUID) -> ScheduleEventRow | None: ...

    def count_events(self, user_id: UUID) -> int: ...

    def create_event(self, user_id: UUID, data: NewScheduleEvent) -> ScheduleEventRow: ...

    # Changes only the fields sent; None when the user does not own the event.
    def update_event(
        self, user_id: UUID, event_id: UUID, patch: ScheduleEventPatch
    ) -> ScheduleEventRow | None: ...

    # Also deletes its check-ins and reminders (on delete cascade).
    def delete_event(self, user_id: UUID, event_id: UUID) -> bool: ...

    # "This and following" in one step: end the old event on end_until, then add new_event
    # (None for delete). Returns [old] or [old, new]; [] when the user does not own the event.
    def split_event(
        self,
        user_id: UUID,
        event_id: UUID,
        end_until: date,
        new_event: NewScheduleEvent | None,
    ) -> list[ScheduleEventRow]: ...

    # Check-ins of the user with from_day <= occ_day <= to_day.
    def list_checkins(
        self, user_id: UUID, from_day: date, to_day: date
    ) -> list[ScheduleCheckinRow]: ...

    def get_checkin(
        self, user_id: UUID, event_id: UUID, occ_day: date
    ) -> ScheduleCheckinRow | None: ...

    # Insert the check-in, or return the one already there with its first checkin_at.
    def upsert_checkin(
        self, user_id: UUID, event_id: UUID, occ_day: date, checkin_at: datetime
    ) -> ScheduleCheckinRow: ...

    # Set done_at and session_id once; a done check-in is returned unchanged. None: no check-in.
    def mark_done(
        self, user_id: UUID, event_id: UUID, occ_day: date, session_id: UUID, done_at: datetime
    ) -> ScheduleCheckinRow | None: ...

    # Reminder rows of the user's events with from_day <= occ_day <= to_day.
    def list_reminders(
        self, user_id: UUID, from_day: date, to_day: date
    ) -> list[ScheduleReminderRow]: ...

    # Events of every user with start_date <= until_day, for the reminder job.
    def list_reminder_candidates(self, until_day: date) -> list[ScheduleEventRow]: ...

    # Insert the row only if none exists. True only for the call that inserted it, so at
    # most one run sends the email of a session.
    def claim_reminder(
        self, event_id: UUID, occ_day: date, status: ReminderStatus, attempted_at: datetime
    ) -> bool: ...

    def set_reminder_status(
        self, event_id: UUID, occ_day: date, status: ReminderStatus, sent_at: datetime | None
    ) -> None: ...

    # Every event of the user (check-ins and reminders go with them), for deleting an account.
    def delete_user_schedule(self, user_id: UUID) -> int: ...


# public.weekly_reports on the core project (ADR-023, 0016). The rules (which sessions, the numbers,
# the text) live in src/app/weekly/; the repo only stores and reads. Rows with basis "none" are
# kept for the job only: the reads below never return them.
class WeeklyReportRepo(Protocol):
    # Users whose last full local week has no row yet, oldest account first (the cron job).
    def list_candidates(self, default_timezone: str, limit: int) -> list[WeeklyCandidate]: ...

    # Insert one row; None when (user_id, week_start) is already stored (nothing changes).
    def insert_report(self, user_id: UUID, data: NewWeeklyReport) -> WeeklyReportRow | None: ...

    def get_latest(self, user_id: UUID) -> WeeklyReportRow | None: ...

    def get_report(self, user_id: UUID, week_start: date) -> WeeklyReportRow | None: ...

    # Newest first, week_start < before (all weeks when before is None), at most limit.
    def list_reports(
        self, user_id: UUID, before: date | None, limit: int
    ) -> list[WeeklyReportRow]: ...

    def set_emailed(self, user_id: UUID, week_start: date, emailed_at: datetime) -> None: ...

    # Delete shown reports (one week, or all when week_start is None). The row stays with
    # basis "none", so the job does not build it again.
    # Returns how many were hidden.
    def hide_reports(self, user_id: UUID, week_start: date | None) -> int: ...

    # Every row with week_start < keep_from (also basis "none"). Returns how many were deleted.
    def delete_before(self, user_id: UUID, keep_from: date) -> int: ...

    # Every row of the user, for deleting an account.
    def delete_user_reports(self, user_id: UUID) -> int: ...


# public.period_reports on the core project (ADR-025, 0018): Monthly Reports (one row per month)
# and the Overview Report (one row per user, replaced). The rules live in src/app/weekly/; the repo
# only stores and reads. Rows with basis "none" are kept for the job only: reads skip them.
class PeriodReportRepo(Protocol):
    # Users whose last full local month has no Monthly Report row yet, oldest account first.
    def list_monthly_candidates(
        self, default_timezone: str, limit: int
    ) -> list[MonthlyCandidate]: ...

    # Insert one Monthly Report; None when (user_id, month) is already stored (nothing changes).
    def insert_monthly(self, user_id: UUID, data: NewPeriodReport) -> PeriodReportRow | None: ...

    # Store the user's Overview Report in place of the one before it.
    def replace_overview(self, user_id: UUID, data: NewPeriodReport) -> PeriodReportRow: ...

    def get_overview(self, user_id: UUID) -> PeriodReportRow | None: ...

    def get_latest_monthly(self, user_id: UUID) -> PeriodReportRow | None: ...

    def get_monthly(self, user_id: UUID, month_start: date) -> PeriodReportRow | None: ...

    # Newest first, period_start < before (all months when before is None), at most limit.
    def list_monthly(
        self, user_id: UUID, before: date | None, limit: int
    ) -> list[PeriodReportRow]: ...

    # Delete shown Monthly Reports (one month, or all when month_start is None), kept as
    # basis "none" rows like hide_reports. Returns how many were hidden.
    def hide_monthly(self, user_id: UUID, month_start: date | None) -> int: ...

    def set_monthly_emailed(
        self, user_id: UUID, month_start: date, emailed_at: datetime
    ) -> None: ...

    # Monthly rows with period_start < keep_from (also basis "none"). Returns how many.
    def delete_monthly_before(self, user_id: UUID, keep_from: date) -> int: ...

    # Every row of the user, for deleting an account.
    def delete_user_reports(self, user_id: UUID) -> int: ...


class AudioStore(Protocol):
    def upload_file(
        self,
        user_id: UUID,
        bucket: str,
        path: str,
        content: bytes,
        content_type: str,
        upsert: bool = False,
    ) -> None: ...

    def download_file(self, user_id: UUID, bucket: str, path: str) -> bytes: ...

    def delete_files(self, user_id: UUID, bucket: str, paths: list[str]) -> None: ...

    def create_signed_url(self, user_id: UUID, bucket: str, path: str, ttl_s: int) -> str: ...

    # Every object under `{user_id}/` in the bucket (all pages), for deleting an account.
    def list_user_files(self, user_id: UUID, bucket: str) -> list[str]: ...

    # Delete every object under `{user_id}/`, then list again; StorageError unless it is empty.
    def delete_user_folder(self, user_id: UUID, bucket: str) -> None: ...

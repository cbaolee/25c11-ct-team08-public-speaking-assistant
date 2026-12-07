"""Supabase implementation of the repository interfaces in repositories.py.

The backend uses the service key, which bypasses RLS. Every query therefore
filters by the owner itself (`id` for profiles, `user_id` for other tables).
All functions are sync; async endpoints call them via run_in_threadpool.
"""

import math
from collections.abc import Callable
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

from postgrest.exceptions import APIError
from storage3.exceptions import StorageApiError
from supabase import Client

from src.app.config import max_list_page_size
from src.app.db.models import (
    EMPTIED_REPORT,
    SESSION_METRIC_PATHS,
    SESSION_STATS_COLUMNS,
    BaselineRow,
    ConflictError,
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
    ScriptDuplicateBodyError,
    ScriptDuplicateTitleError,
    ScriptPatch,
    ScriptRow,
    ScriptSummary,
    SessionRow,
    SessionStatsRow,
    SessionSummary,
    StorageError,
    WeeklyCandidate,
    WeeklyReportRow,
    build_avatar_path,
    build_object_path,
    decode_cursor,
)

UNIQUE_VIOLATION = "23505"
MAX_BEYOND_ROWS = 1000
STORAGE_LIST_PAGE = 100  # objects per Storage list call (and per remove call)
MAX_STORAGE_LIST_CALLS = 1000  # guard against a listing that never ends

SCRIPT_SUMMARY_COLUMNS = "id,title,body,created_at,version"  # version: 0015
# PostgREST JSON paths ("alias:result->section->key") read the chart numbers inside result
SESSION_SUMMARY_COLUMNS = ",".join(
    [
        "id,created_at,topic,status,overall,label,components,is_compact,script_id",
        "audio_duration_s",
        *(f"{name}:result->{a}->{b}" for name, (a, b) in SESSION_METRIC_PATHS.items()),
    ]
)


def _execute(query):
    """Run a PostgREST query and turn library errors into StorageError."""
    try:
        return query.execute()
    except APIError as err:
        if err.code == UNIQUE_VIOLATION:
            raise ConflictError("Record already exists") from err
        raise StorageError("Database request failed") from err
    except Exception as err:
        raise StorageError("Database request failed") from err


def _validate_limit(limit: int) -> None:
    if not 1 <= limit <= max_list_page_size:
        raise ValueError(f"limit must be between 1 and {max_list_page_size}")


def _newest_page(query, limit: int, cursor: str | None):
    """Order newest first by (created_at, id) and keep rows after the cursor."""
    _validate_limit(limit)
    query = query.order("created_at", desc=True).order("id", desc=True).limit(limit)
    if cursor is not None:
        cursor_created_at, cursor_id = decode_cursor(cursor)
        stamp = cursor_created_at.isoformat()
        query = query.or_(f'created_at.lt."{stamp}",and(created_at.eq."{stamp}",id.lt.{cursor_id})')
    return query


def _first(rows: list[dict]) -> dict | None:
    return rows[0] if rows else None


class SupabaseProfileRepo:
    def __init__(self, client: Client) -> None:
        self._client = client

    def _table(self):
        return self._client.table("profiles")

    def get_profile(self, user_id: UUID) -> ProfileRow | None:
        resp = _execute(self._table().select("*").eq("id", str(user_id)).limit(1))
        row = _first(resp.data)
        return ProfileRow.model_validate(row) if row else None

    def upsert_profile(self, user_id: UUID, data: ProfileUpsert) -> ProfileRow:
        values = {"id": str(user_id), **data.model_dump(mode="json")}
        resp = _execute(self._table().upsert(values, on_conflict="id"))
        row = _first(resp.data)
        if row is None:
            raise StorageError("Profile upsert returned no row")
        return ProfileRow.model_validate(row)

    def update_profile(self, user_id: UUID, patch: ProfilePatch) -> ProfileRow | None:
        values = patch.model_dump(mode="json", exclude_unset=True)
        if not values:
            return self.get_profile(user_id)
        resp = _execute(self._table().update(values).eq("id", str(user_id)))
        row = _first(resp.data)
        return ProfileRow.model_validate(row) if row else None

    def set_consent(self, user_id: UUID, consent_recording: bool) -> ProfileRow | None:
        values = {
            "consent_recording": consent_recording,
            "consent_updated_at": datetime.now(UTC).isoformat(),
        }
        resp = _execute(self._table().update(values).eq("id", str(user_id)))
        row = _first(resp.data)
        return ProfileRow.model_validate(row) if row else None

    def set_avatar_path(self, user_id: UUID, avatar_path: str | None) -> ProfileRow | None:
        resp = _execute(self._table().update({"avatar_path": avatar_path}).eq("id", str(user_id)))
        row = _first(resp.data)
        return ProfileRow.model_validate(row) if row else None

    def merge_preferences(self, user_id: UUID, patch: dict[str, Any]) -> ProfileRow | None:
        # One SQL statement (db/migration_main/0003): keys not in `patch` are kept.
        params = {"p_user_id": str(user_id), "p_patch": patch}
        resp = _execute(self._client.rpc("merge_profile_preferences", params))
        row = _first(resp.data)
        return ProfileRow.model_validate(row) if row else None

    def delete_profile(self, user_id: UUID) -> bool:
        # Child rows go via "on delete cascade"; files are removed by the caller.
        resp = _execute(self._table().delete().eq("id", str(user_id)))
        return len(resp.data) > 0


class SupabaseBaselineRepo:
    def __init__(self, client: Client) -> None:
        self._client = client

    def _table(self):
        return self._client.table("baselines")

    def get_current_baseline(self, user_id: UUID) -> BaselineRow | None:
        resp = _execute(
            self._table().select("*").eq("user_id", str(user_id)).eq("is_current", True).limit(1)
        )
        row = _first(resp.data)
        return BaselineRow.model_validate(row) if row else None

    def replace_current_baseline(
        self, user_id: UUID, data: NewBaseline
    ) -> tuple[BaselineRow, BaselineRow | None]:
        values = data.model_dump(mode="json")
        resp = _execute(
            self._client.rpc(
                "replace_current_baseline",
                {
                    "p_user_id": str(user_id),
                    "p_id": str(values["id"]),
                    "p_hesitation_threshold_s": values["hesitation_threshold_s"],
                    "p_median_pause_s": values.get("median_pause_s"),
                    "p_median_f0_hz": values.get("median_f0_hz"),
                    "p_mean_loudness_db": values.get("mean_loudness_db"),
                    "p_flags": values["flags"],
                    "p_audio_path": values.get("audio_path"),
                },
            )
        )
        payload = resp.data
        if isinstance(payload, list):
            payload = payload[0] if payload else None
        if not isinstance(payload, dict):
            raise StorageError("Baseline insert returned no row")
        new_row = payload.get("new_row")
        previous_row = payload.get("previous_row")
        if not isinstance(new_row, dict):
            raise StorageError("Baseline insert returned no row")
        return (
            BaselineRow.model_validate(new_row),
            BaselineRow.model_validate(previous_row) if isinstance(previous_row, dict) else None,
        )


class SupabaseScriptRepo:
    def __init__(self, client: Client) -> None:
        self._client = client

    def _table(self):
        return self._client.table("scripts")

    def create_script(self, user_id: UUID, data: NewScript) -> ScriptRow:
        values = {**data.model_dump(mode="json"), "user_id": str(user_id)}
        try:
            resp = _execute(self._table().insert(values))
        except ConflictError as err:
            twin = self.find_script_by_hash(user_id, data.content_hash)
            if twin is not None:
                raise ScriptDuplicateBodyError(twin) from err
            twin = self.find_script_by_title(user_id, data.title)
            if twin is not None:
                raise ScriptDuplicateTitleError(twin) from err
            raise
        row = _first(resp.data)
        if row is None:
            raise StorageError("Script insert returned no row")
        return ScriptRow.model_validate(row)

    def get_script(self, user_id: UUID, script_id: UUID) -> ScriptRow | None:
        resp = _execute(
            self._table().select("*").eq("id", str(script_id)).eq("user_id", str(user_id)).limit(1)
        )
        row = _first(resp.data)
        return ScriptRow.model_validate(row) if row else None

    def find_script_by_hash(self, user_id: UUID, content_hash: str) -> ScriptRow | None:
        resp = _execute(
            self._table()
            .select("*")
            .eq("user_id", str(user_id))
            .eq("content_hash", content_hash)
            .order("created_at", desc=True)
            .order("id", desc=True)
            .limit(1)
        )
        row = _first(resp.data)
        return ScriptRow.model_validate(row) if row else None

    def find_script_by_title(self, user_id: UUID, title: str) -> ScriptRow | None:
        resp = _execute(
            self._table()
            .select("*")
            .eq("user_id", str(user_id))
            .order("created_at", desc=True)
            .order("id", desc=True)
        )
        normalized = title.strip().lower()
        for row in resp.data:
            if str(row.get("title", "")).strip().lower() == normalized:
                return ScriptRow.model_validate(row)
        return None

    def list_scripts(self, user_id: UUID, limit: int, cursor: str | None) -> list[ScriptSummary]:
        query = self._table().select(SCRIPT_SUMMARY_COLUMNS).eq("user_id", str(user_id))
        resp = _execute(_newest_page(query, limit, cursor))
        return [
            ScriptSummary(
                id=row["id"],
                title=row["title"],
                word_count=len(row["body"].split()),
                created_at=row["created_at"],
                version=row.get("version", 1),
            )
            for row in resp.data
        ]

    def count_scripts(self, user_id: UUID) -> int:
        resp = _execute(
            self._table().select("id", count="exact", head=True).eq("user_id", str(user_id))
        )
        return resp.count or 0

    def update_script(self, user_id: UUID, script_id: UUID, patch: ScriptPatch) -> ScriptRow | None:
        values = patch.model_dump(exclude_none=True)
        if not values:
            return self.get_script(user_id, script_id)
        try:
            resp = _execute(
                self._table().update(values).eq("id", str(script_id)).eq("user_id", str(user_id))
            )
        except ConflictError as err:
            if patch.content_hash is not None:
                twin = self.find_script_by_hash(user_id, patch.content_hash)
                if twin is not None and twin.id != script_id:
                    raise ScriptDuplicateBodyError(twin) from err
            if patch.title is not None:
                twin = self.find_script_by_title(user_id, patch.title)
                if twin is not None and twin.id != script_id:
                    raise ScriptDuplicateTitleError(twin) from err
            raise
        row = _first(resp.data)
        return ScriptRow.model_validate(row) if row else None

    def delete_script(self, user_id: UUID, script_id: UUID) -> bool:
        # sessions.script_id is set to null by "on delete set null".
        resp = _execute(self._table().delete().eq("id", str(script_id)).eq("user_id", str(user_id)))
        return len(resp.data) > 0


class SupabaseSessionRepo:
    def __init__(self, client: Client) -> None:
        self._client = client

    def _table(self):
        return self._client.table("sessions")

    def create_session(self, user_id: UUID, data: NewSession) -> SessionRow:
        values = {
            **data.model_dump(mode="json"),
            "user_id": str(user_id),
            "is_compact": False,
            "mistakes": None,
        }
        resp = _execute(self._table().insert(values))
        row = _first(resp.data)
        if row is None:
            raise StorageError("Session insert returned no row")
        return SessionRow.model_validate(row)

    def get_session(self, user_id: UUID, session_id: UUID) -> SessionRow | None:
        resp = _execute(
            self._table().select("*").eq("id", str(session_id)).eq("user_id", str(user_id)).limit(1)
        )
        row = _first(resp.data)
        return SessionRow.model_validate(row) if row else None

    def set_coach_note_if_empty(self, user_id: UUID, session_id: UUID, note: dict) -> bool:
        resp = _execute(
            self._table().update({"coach_note": note}).eq("id", str(session_id))
            .eq("user_id", str(user_id)).is_("coach_note", "null")
        )
        return len(resp.data) > 0

    def list_sessions(self, user_id: UUID, limit: int, cursor: str | None) -> list[SessionSummary]:
        query = (
            self._table()
            .select(SESSION_SUMMARY_COLUMNS)
            .eq("user_id", str(user_id))
            .neq("status", "insufficient_audio")
        )
        resp = _execute(_newest_page(query, limit, cursor))
        return [SessionSummary.model_validate(row) for row in resp.data]

    def list_score_history(self, user_id: UUID, limit: int) -> list[ScorePoint]:
        _validate_limit(limit)
        resp = _execute(
            self._table()
            .select("id,created_at,overall")
            .eq("user_id", str(user_id))
            .neq("status", "insufficient_audio")
            .order("created_at", desc=True)
            .order("id", desc=True)
            .limit(limit)
        )
        rows = reversed(resp.data)  # the newest `limit` rows, returned OLD -> NEW
        return [
            ScorePoint(session_id=row["id"], created_at=row["created_at"], overall=row["overall"])
            for row in rows
        ]

    def list_scored_before(
        self, user_id: UUID, before: datetime, limit: int
    ) -> list[SessionStatsRow]:
        _validate_limit(limit)
        resp = _execute(
            self._table()
            .select(SESSION_STATS_COLUMNS)
            .eq("user_id", str(user_id))
            .eq("status", "ok")
            .lt("created_at", before.isoformat())
            .order("created_at", desc=True)
            .order("id", desc=True)
            .limit(limit)
        )
        return [SessionStatsRow.model_validate(row) for row in resp.data]

    def list_full_beyond(self, user_id: UUID, keep: int) -> list[SessionRow]:
        if keep < 0:
            raise ValueError("keep must be non-negative")
        resp = _execute(
            self._table()
            .select("*")
            .eq("user_id", str(user_id))
            .eq("is_compact", False)
            .neq("status", "insufficient_audio")
            .order("created_at", desc=True)
            .order("id", desc=True)
            .range(keep, keep + MAX_BEYOND_ROWS - 1)
        )
        return [SessionRow.model_validate(row) for row in resp.data]

    def list_compact_beyond(self, user_id: UUID, keep: int) -> list[SessionRow]:
        if keep < 0:
            raise ValueError("keep must be non-negative")
        resp = _execute(
            self._table()
            .select("*")
            .eq("user_id", str(user_id))
            .eq("is_compact", True)
            .order("created_at", desc=True)
            .order("id", desc=True)
            .range(keep, keep + MAX_BEYOND_ROWS - 1)
        )
        return [SessionRow.model_validate(row) for row in resp.data]

    def save_compact_session(
        self,
        user_id: UUID,
        session_id: UUID,
        summary: dict,
        mistakes: list[dict],
    ) -> bool:
        # The repo only updates the row; the caller deletes the files via AudioStore.
        values = {
            "result": summary,
            "mistakes": mistakes,
            "is_compact": True,
            "audio_path": None,
            "series_path": None,
        }
        resp = _execute(
            self._table()
            .update(values)
            .eq("id", str(session_id))
            .eq("user_id", str(user_id))
            .eq("is_compact", False)
        )
        return len(resp.data) > 0

    def delete_session(self, user_id: UUID, session_id: UUID) -> bool:
        resp = _execute(
            self._table().delete().eq("id", str(session_id)).eq("user_id", str(user_id))
        )
        return len(resp.data) > 0

    def delete_user_sessions(self, user_id: UUID) -> int:
        resp = _execute(self._table().delete().eq("user_id", str(user_id)))
        return len(resp.data or [])


def _utc_now() -> datetime:
    return datetime.now(UTC)


class SupabaseRateLimitRepo:
    """public.hit_rate_limit() on the core project (db/migration_main/0011_auth_rate_limits.sql)."""

    def __init__(self, client: Client, now: Callable[[], datetime] = _utc_now) -> None:
        self._client = client
        self._now = now

    def hit(self, bucket: str, key: str, max_hits: int, window_s: int) -> bool:
        params = {"p_bucket": bucket, "p_key": key, "p_max": max_hits, "p_window_s": window_s}
        data = _execute(self._client.rpc("hit_rate_limit", params)).data
        if isinstance(data, list):  # some client versions wrap a scalar result in a list
            data = data[0] if data else None
        if isinstance(data, dict):
            data = data.get("hit_rate_limit")
        if not isinstance(data, bool):
            raise StorageError("hit_rate_limit returned no answer")
        return data

    def retry_after_s(self, bucket: str, key: str, window_s: int) -> int:
        query = self._client.table("auth_rate_limits").select("window_start")
        row = _first(_execute(query.eq("bucket", bucket).eq("key", key).limit(1)).data)
        try:
            start = datetime.fromisoformat(row["window_start"])
        except (KeyError, TypeError, ValueError):  # no row, no field or not a timestamp
            return window_s
        if start.tzinfo is None:
            start = start.replace(tzinfo=UTC)
        elapsed_s = (self._now() - start).total_seconds()
        # +1 s for clock skew between this server and Postgres (heuristic, not measured)
        left_s = math.ceil(window_s - elapsed_s) + 1
        return min(max(left_s, 1), window_s)

    def hits_in_window(self, bucket: str, key: str, window_s: int) -> int:
        query = self._client.table("auth_rate_limits").select("window_start,hits")
        row = _first(_execute(query.eq("bucket", bucket).eq("key", key).limit(1)).data)
        try:
            start = datetime.fromisoformat(row["window_start"])
            hits = int(row["hits"])
        except (KeyError, TypeError, ValueError):  # no row, no field or not a number
            return 0
        if start.tzinfo is None:
            start = start.replace(tzinfo=UTC)
        if (self._now() - start).total_seconds() >= window_s:
            return 0
        return max(hits, 0)


SCHEDULE_PAGE = 1000  # PostgREST returns at most this many rows per call by default
SCHEDULE_REMINDER_COLUMNS = (
    "event_id,occ_day,status,attempted_at,sent_at,schedule_events!inner(user_id)"
)


class SupabaseIdempotencyRepo:
    """public.idempotency_keys on the core project (db/migration_main/0015)."""

    def __init__(self, client: Client) -> None:
        self._client = client

    def _table(self):
        return self._client.table("idempotency_keys")

    def _get(self, user_id: UUID, key: str) -> IdempotencyRecord | None:
        query = self._table().select("*").eq("user_id", str(user_id)).eq("key", key).limit(1)
        row = _first(_execute(query).data)
        return IdempotencyRecord.model_validate(row) if row else None

    def claim(self, user_id: UUID, key: str, request_hash: str) -> IdempotencyRecord | None:
        row = {"user_id": str(user_id), "key": key, "request_hash": request_hash}
        try:
            _execute(self._table().insert(row))
            return None
        except ConflictError:
            # The primary key (user_id, key) makes the insert the lock: only one request wins.
            existing = self._get(user_id, key)
            if existing is None:  # purged between the two calls: treat the key as taken
                raise StorageError("Idempotency key could not be read") from None
            return existing

    def complete(self, user_id: UUID, key: str, response_status: int, response: Any) -> None:
        values = {"status": "done", "response_status": response_status, "response": response}
        _execute(self._table().update(values).eq("user_id", str(user_id)).eq("key", key))

    def release(self, user_id: UUID, key: str) -> None:
        _execute(
            self._table()
            .delete()
            .eq("user_id", str(user_id))
            .eq("key", key)
            .eq("status", "pending")
        )


_EMPTIED = EMPTIED_REPORT | {"session_ids": [], "stats": {}}


class SupabaseWeeklyReportRepo:
    """public.weekly_reports on the core project (db/migration_main/0016_weekly_reports.sql)."""

    def __init__(self, client: Client) -> None:
        self._client = client

    def _table(self):
        return self._client.table("weekly_reports")

    def _shown(self, user_id: UUID):
        return self._table().select("*").eq("user_id", str(user_id)).neq("basis", "none")

    def list_candidates(self, default_timezone: str, limit: int) -> list[WeeklyCandidate]:
        params = {"p_default_tz": default_timezone, "p_limit": limit}
        data = _execute(self._client.rpc("weekly_report_candidates", params)).data or []
        return [WeeklyCandidate.model_validate(row) for row in data]

    def insert_report(self, user_id: UUID, data: NewWeeklyReport) -> WeeklyReportRow | None:
        values = {**data.model_dump(mode="json"), "user_id": str(user_id)}
        query = self._table().upsert(
            values, on_conflict="user_id,week_start", ignore_duplicates=True
        )
        row = _first(_execute(query).data)
        return WeeklyReportRow.model_validate(row) if row else None

    def get_latest(self, user_id: UUID) -> WeeklyReportRow | None:
        query = self._shown(user_id).order("week_start", desc=True).limit(1)
        row = _first(_execute(query).data)
        return WeeklyReportRow.model_validate(row) if row else None

    def get_report(self, user_id: UUID, week_start: date) -> WeeklyReportRow | None:
        query = self._shown(user_id).eq("week_start", week_start.isoformat()).limit(1)
        row = _first(_execute(query).data)
        return WeeklyReportRow.model_validate(row) if row else None

    def list_reports(self, user_id: UUID, before: date | None, limit: int) -> list[WeeklyReportRow]:
        _validate_limit(limit)
        query = self._shown(user_id)
        if before is not None:
            query = query.lt("week_start", before.isoformat())
        query = query.order("week_start", desc=True).limit(limit)
        return [WeeklyReportRow.model_validate(row) for row in _execute(query).data]

    def set_emailed(self, user_id: UUID, week_start: date, emailed_at: datetime) -> None:
        _execute(
            self._table()
            .update({"emailed_at": emailed_at.isoformat()})
            .eq("user_id", str(user_id))
            .eq("week_start", week_start.isoformat())
        )

    def hide_reports(self, user_id: UUID, week_start: date | None) -> int:
        query = self._table().update(_EMPTIED).eq("user_id", str(user_id)).neq("basis", "none")
        if week_start is not None:
            query = query.eq("week_start", week_start.isoformat())
        return len(_execute(query).data or [])

    def delete_before(self, user_id: UUID, keep_from: date) -> int:
        resp = _execute(
            self._table()
            .delete()
            .eq("user_id", str(user_id))
            .lt("week_start", keep_from.isoformat())
        )
        return len(resp.data or [])

    def delete_user_reports(self, user_id: UUID) -> int:
        resp = _execute(self._table().delete().eq("user_id", str(user_id)))
        return len(resp.data or [])


class SupabasePeriodReportRepo:
    """public.period_reports on the core project (db/migration_main/0018_period_reports.sql)."""

    def __init__(self, client: Client) -> None:
        self._client = client

    def _table(self):
        return self._client.table("period_reports")

    def _shown(self, user_id: UUID, kind: str):
        return (
            self._table()
            .select("*")
            .eq("user_id", str(user_id))
            .eq("kind", kind)
            .neq("basis", "none")
        )

    def _values(self, user_id: UUID, data: NewPeriodReport) -> dict:
        return {**data.model_dump(mode="json"), "user_id": str(user_id)}

    def list_monthly_candidates(self, default_timezone: str, limit: int) -> list[MonthlyCandidate]:
        params = {"p_default_tz": default_timezone, "p_limit": limit}
        data = _execute(self._client.rpc("monthly_report_candidates", params)).data or []
        return [MonthlyCandidate.model_validate(row) for row in data]

    def insert_monthly(self, user_id: UUID, data: NewPeriodReport) -> PeriodReportRow | None:
        query = self._table().upsert(
            self._values(user_id, data),
            on_conflict="user_id,kind,period_start",
            ignore_duplicates=True,
        )
        row = _first(_execute(query).data)
        return PeriodReportRow.model_validate(row) if row else None

    def replace_overview(self, user_id: UUID, data: NewPeriodReport) -> PeriodReportRow:
        # One overview row per user (partial unique index): remove the old one, then insert
        _execute(self._table().delete().eq("user_id", str(user_id)).eq("kind", "overview"))
        row = _first(_execute(self._table().insert(self._values(user_id, data))).data)
        if row is None:
            raise StorageError("The overview report was not stored")
        return PeriodReportRow.model_validate(row)

    def _one(self, query) -> PeriodReportRow | None:
        row = _first(_execute(query.limit(1)).data)
        return PeriodReportRow.model_validate(row) if row else None

    def get_overview(self, user_id: UUID) -> PeriodReportRow | None:
        return self._one(self._shown(user_id, "overview"))

    def get_latest_monthly(self, user_id: UUID) -> PeriodReportRow | None:
        return self._one(self._shown(user_id, "monthly").order("period_start", desc=True))

    def get_monthly(self, user_id: UUID, month_start: date) -> PeriodReportRow | None:
        return self._one(
            self._shown(user_id, "monthly").eq("period_start", month_start.isoformat())
        )

    def list_monthly(self, user_id: UUID, before: date | None, limit: int) -> list[PeriodReportRow]:
        _validate_limit(limit)
        query = self._shown(user_id, "monthly")
        if before is not None:
            query = query.lt("period_start", before.isoformat())
        query = query.order("period_start", desc=True).limit(limit)
        return [PeriodReportRow.model_validate(row) for row in _execute(query).data]

    def hide_monthly(self, user_id: UUID, month_start: date | None) -> int:
        query = (
            self._table()
            .update(_EMPTIED)
            .eq("user_id", str(user_id))
            .eq("kind", "monthly")
            .neq("basis", "none")
        )
        if month_start is not None:
            query = query.eq("period_start", month_start.isoformat())
        return len(_execute(query).data or [])

    def set_monthly_emailed(self, user_id: UUID, month_start: date, emailed_at: datetime) -> None:
        _execute(
            self._table()
            .update({"emailed_at": emailed_at.isoformat()})
            .eq("user_id", str(user_id))
            .eq("kind", "monthly")
            .eq("period_start", month_start.isoformat())
        )

    def delete_monthly_before(self, user_id: UUID, keep_from: date) -> int:
        resp = _execute(
            self._table()
            .delete()
            .eq("user_id", str(user_id))
            .eq("kind", "monthly")
            .lt("period_start", keep_from.isoformat())
        )
        return len(resp.data or [])

    def delete_user_reports(self, user_id: UUID) -> int:
        resp = _execute(self._table().delete().eq("user_id", str(user_id)))
        return len(resp.data or [])


class SupabaseScheduleRepo:
    """Schedule tables on the core project (db/migration_main/0012_schedule.sql)."""

    def __init__(self, client: Client) -> None:
        self._client = client

    def _events(self):
        return self._client.table("schedule_events")

    def _checkins(self):
        return self._client.table("schedule_checkins")

    def _reminders(self):
        return self._client.table("schedule_reminders")

    @staticmethod
    def _event_json(data: NewScheduleEvent) -> dict[str, Any]:
        values = data.model_dump(mode="json")
        if values["schedule_set_at"] is None:
            del values["schedule_set_at"]  # let the column default now() fill it
        return values

    def list_events(self, user_id: UUID, start_date_to: date) -> list[ScheduleEventRow]:
        query = (
            self._events()
            .select("*")
            .eq("user_id", str(user_id))
            .lte("start_date", start_date_to.isoformat())
        )
        return [ScheduleEventRow.model_validate(r) for r in _execute(query).data]

    def get_event(self, user_id: UUID, event_id: UUID) -> ScheduleEventRow | None:
        query = self._events().select("*").eq("user_id", str(user_id)).eq("id", str(event_id))
        row = _first(_execute(query.limit(1)).data)
        return ScheduleEventRow.model_validate(row) if row else None

    def count_events(self, user_id: UUID) -> int:
        query = self._events().select("id", count="exact").eq("user_id", str(user_id)).limit(1)
        return _execute(query).count or 0

    def create_event(self, user_id: UUID, data: NewScheduleEvent) -> ScheduleEventRow:
        values = self._event_json(data) | {"user_id": str(user_id)}
        row = _first(_execute(self._events().insert(values)).data)
        if row is None:
            raise StorageError("Insert returned no event")
        return ScheduleEventRow.model_validate(row)

    def update_event(
        self, user_id: UUID, event_id: UUID, patch: ScheduleEventPatch
    ) -> ScheduleEventRow | None:
        values = patch.model_dump(mode="json", exclude_unset=True)
        values["updated_at"] = datetime.now(UTC).isoformat()
        query = self._events().update(values).eq("user_id", str(user_id)).eq("id", str(event_id))
        row = _first(_execute(query).data)
        return ScheduleEventRow.model_validate(row) if row else None

    def delete_event(self, user_id: UUID, event_id: UUID) -> bool:
        query = self._events().delete().eq("user_id", str(user_id)).eq("id", str(event_id))
        return bool(_execute(query).data)

    def split_event(
        self,
        user_id: UUID,
        event_id: UUID,
        end_until: date,
        new_event: NewScheduleEvent | None,
    ) -> list[ScheduleEventRow]:
        params = {
            "p_user_id": str(user_id),
            "p_event_id": str(event_id),
            "p_end_until": end_until.isoformat(),
            "p_new_event": self._event_json(new_event) if new_event else None,
        }
        rows = _execute(self._client.rpc("split_schedule_event", params)).data or []
        return [ScheduleEventRow.model_validate(r) for r in rows]

    def list_checkins(
        self, user_id: UUID, from_day: date, to_day: date
    ) -> list[ScheduleCheckinRow]:
        query = (
            self._checkins()
            .select("*")
            .eq("user_id", str(user_id))
            .gte("occ_day", from_day.isoformat())
            .lte("occ_day", to_day.isoformat())
        )
        return [ScheduleCheckinRow.model_validate(r) for r in _execute(query).data]

    def get_checkin(
        self, user_id: UUID, event_id: UUID, occ_day: date
    ) -> ScheduleCheckinRow | None:
        query = (
            self._checkins()
            .select("*")
            .eq("user_id", str(user_id))
            .eq("event_id", str(event_id))
            .eq("occ_day", occ_day.isoformat())
        )
        row = _first(_execute(query.limit(1)).data)
        return ScheduleCheckinRow.model_validate(row) if row else None

    def upsert_checkin(
        self, user_id: UUID, event_id: UUID, occ_day: date, checkin_at: datetime
    ) -> ScheduleCheckinRow:
        values = {
            "event_id": str(event_id),
            "occ_day": occ_day.isoformat(),
            "user_id": str(user_id),
            "checkin_at": checkin_at.isoformat(),
        }
        # on conflict do nothing: a second check-in keeps the first checkin_at
        _execute(
            self._checkins().upsert(values, on_conflict="event_id,occ_day", ignore_duplicates=True)
        )
        row = self.get_checkin(user_id, event_id, occ_day)
        if row is None:
            raise StorageError("Check-in was not stored")
        return row

    def mark_done(
        self, user_id: UUID, event_id: UUID, occ_day: date, session_id: UUID, done_at: datetime
    ) -> ScheduleCheckinRow | None:
        query = (
            self._checkins()
            .update({"done_at": done_at.isoformat(), "session_id": str(session_id)})
            .eq("user_id", str(user_id))
            .eq("event_id", str(event_id))
            .eq("occ_day", occ_day.isoformat())
            .is_("done_at", "null")  # done once: a second call changes nothing
        )
        row = _first(_execute(query).data)
        if row:
            return ScheduleCheckinRow.model_validate(row)
        return self.get_checkin(user_id, event_id, occ_day)

    def list_reminders(
        self, user_id: UUID, from_day: date, to_day: date
    ) -> list[ScheduleReminderRow]:
        # schedule_reminders has no user_id: filter through the event it belongs to
        query = (
            self._reminders()
            .select(SCHEDULE_REMINDER_COLUMNS)
            .eq("schedule_events.user_id", str(user_id))
            .gte("occ_day", from_day.isoformat())
            .lte("occ_day", to_day.isoformat())
        )
        return [ScheduleReminderRow.model_validate(r) for r in _execute(query).data]

    def list_reminder_candidates(self, until_day: date) -> list[ScheduleEventRow]:
        rows: list[dict] = []
        while True:
            query = (
                self._events()
                .select("*")
                .lte("start_date", until_day.isoformat())
                .order("id")
                .range(len(rows), len(rows) + SCHEDULE_PAGE - 1)
            )
            page = _execute(query).data
            rows.extend(page)
            if len(page) < SCHEDULE_PAGE:
                return [ScheduleEventRow.model_validate(r) for r in rows]

    def claim_reminder(
        self, event_id: UUID, occ_day: date, status: ReminderStatus, attempted_at: datetime
    ) -> bool:
        values = {
            "event_id": str(event_id),
            "occ_day": occ_day.isoformat(),
            "status": status,
            "attempted_at": attempted_at.isoformat(),
        }
        # on conflict do nothing returns no row when another run already claimed the session
        query = self._reminders().upsert(
            values, on_conflict="event_id,occ_day", ignore_duplicates=True
        )
        return bool(_execute(query).data)

    def set_reminder_status(
        self, event_id: UUID, occ_day: date, status: ReminderStatus, sent_at: datetime | None
    ) -> None:
        values = {"status": status, "sent_at": sent_at.isoformat() if sent_at else None}
        query = (
            self._reminders()
            .update(values)
            .eq("event_id", str(event_id))
            .eq("occ_day", occ_day.isoformat())
        )
        _execute(query)

    def delete_user_schedule(self, user_id: UUID) -> int:
        return len(_execute(self._events().delete().eq("user_id", str(user_id))).data)


class SupabaseAccountRepo:
    """public.accounts on the core project (db/migration_main/0010_accounts.sql)."""

    def __init__(self, client: Client) -> None:
        self._client = client

    def _table(self):
        return self._client.table("accounts")

    def get_shard(self, user_id: UUID) -> str | None:
        resp = _execute(self._table().select("shard_ref").eq("user_id", str(user_id)).limit(1))
        row = _first(resp.data)
        return None if row is None else str(row["shard_ref"])

    def assign_shard(self, user_id: UUID, shard_ref: str) -> str:
        """Insert unless a row exists (`on conflict do nothing`), then read the stored shard."""
        if not shard_ref:
            raise ValueError("shard_ref must not be empty")
        _execute(
            self._table().upsert(
                {"user_id": str(user_id), "shard_ref": shard_ref},
                on_conflict="user_id",
                ignore_duplicates=True,
            )
        )
        stored = self.get_shard(user_id)
        if stored is None:
            raise StorageError("Account insert returned no row")
        return stored

    def count_by_shard(self) -> dict[str, int]:
        """One small row per user (100 users at most, ADR-012), so the count is done here."""
        resp = _execute(self._table().select("shard_ref"))
        counts: dict[str, int] = {}
        for row in resp.data or []:
            shard_ref = str(row["shard_ref"])
            counts[shard_ref] = counts.get(shard_ref, 0) + 1
        return counts


def _validate_object_path(user_id: UUID, path: str) -> None:
    """Allow only paths made by build_object_path inside the user's own folder."""
    prefix = f"{user_id}/"
    if not isinstance(path, str) or not path.startswith(prefix) or "\\" in path:
        raise StorageError("Object path must be scoped to the current user")
    for suffix in (".series.json", ".webm"):
        object_id = path[len(prefix) : -len(suffix)] if path.endswith(suffix) else ""
        try:
            if build_object_path(user_id, UUID(object_id), suffix) == path:
                return
        except ValueError:
            continue
    if build_avatar_path(user_id) == path:
        return
    raise StorageError("Object path must be created with build_object_path")


def _is_duplicate(err: Exception) -> bool:
    status = str(getattr(err, "status", ""))
    text = str(err).lower()
    return status == "409" or "duplicate" in text or "already exists" in text


class SupabaseAudioStore:
    def __init__(self, client: Client) -> None:
        self._client = client

    def _bucket(self, bucket: str):
        return self._client.storage.from_(bucket)

    def upload_file(
        self,
        user_id: UUID,
        bucket: str,
        path: str,
        content: bytes,
        content_type: str,
        upsert: bool = False,
    ) -> None:
        _validate_object_path(user_id, path)
        if not bucket or not content_type:
            raise ValueError("bucket and content_type are required")
        options = {"content-type": content_type}
        if upsert:
            options["upsert"] = "true"
        try:
            self._bucket(bucket).upload(path, bytes(content), options)
        except StorageApiError as err:
            if _is_duplicate(err):
                raise ConflictError(f"Object already exists: {bucket}/{path}") from err
            raise StorageError(f"Upload failed: {bucket}/{path}") from err
        except Exception as err:
            raise StorageError(f"Upload failed: {bucket}/{path}") from err

    def download_file(self, user_id: UUID, bucket: str, path: str) -> bytes:
        _validate_object_path(user_id, path)
        try:
            return self._bucket(bucket).download(path)
        except Exception as err:
            raise StorageError(f"Download failed: {bucket}/{path}") from err

    def delete_files(self, user_id: UUID, bucket: str, paths: list[str]) -> None:
        for path in paths:
            _validate_object_path(user_id, path)
        if not paths:
            return
        try:
            self._bucket(bucket).remove(list(paths))  # missing files are ignored
        except Exception as err:
            raise StorageError(f"Delete failed in bucket {bucket}") from err

    def create_signed_url(self, user_id: UUID, bucket: str, path: str, ttl_s: int) -> str:
        _validate_object_path(user_id, path)
        if ttl_s <= 0:
            raise ValueError("ttl_s must be positive")
        try:
            resp = self._bucket(bucket).create_signed_url(path, ttl_s)
        except Exception as err:
            raise StorageError(f"Signed URL failed: {bucket}/{path}") from err
        url = resp.get("signedURL") or resp.get("signedUrl")
        if not url:
            raise StorageError(f"Object not found: {bucket}/{path}")
        return url

    def list_user_files(self, user_id: UUID, bucket: str) -> list[str]:
        """All object paths under `{user_id}/`, page by page (Storage returns `limit` per call).

        A listing returns files (with an id) and sub-folders (id is null); sub-folders are
        listed too, so nothing is missed even though our own paths are flat.
        """
        root = str(user_id)
        folders, paths, calls = [root], [], 0
        while folders:
            folder, offset = folders.pop(), 0
            while True:
                calls += 1
                if calls > MAX_STORAGE_LIST_CALLS:
                    raise StorageError(f"Listing did not end in bucket {bucket}")
                options = {
                    "limit": STORAGE_LIST_PAGE,
                    "offset": offset,
                    "sortBy": {"column": "name", "order": "asc"},
                }
                try:
                    page = self._bucket(bucket).list(folder, options)
                except Exception as err:
                    raise StorageError(f"List failed in bucket {bucket}") from err
                for entry in page or []:
                    name = entry.get("name") if isinstance(entry, dict) else None
                    if not name or "/" in name or name in {".", ".."}:
                        continue
                    child = f"{folder}/{name}"
                    (paths if entry.get("id") is not None else folders).append(child)
                if len(page or []) < STORAGE_LIST_PAGE:
                    break
                offset += STORAGE_LIST_PAGE
        return sorted(paths)

    def delete_user_folder(self, user_id: UUID, bucket: str) -> None:
        """Delete the whole `{user_id}/` folder in batches, then check it is empty.

        Idempotent: running it again after a failure deletes what is left.
        """
        paths = self.list_user_files(user_id, bucket)
        prefix = f"{user_id}/"
        if any(not p.startswith(prefix) for p in paths):
            raise StorageError("Object path must be scoped to the current user")
        for start in range(0, len(paths), STORAGE_LIST_PAGE):
            try:
                self._bucket(bucket).remove(paths[start : start + STORAGE_LIST_PAGE])
            except Exception as err:
                raise StorageError(f"Delete failed in bucket {bucket}") from err
        if self.list_user_files(user_id, bucket):
            raise StorageError(f"Folder not empty after delete in bucket {bucket}")

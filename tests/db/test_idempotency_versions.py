"""Idempotency keys and row versions (migration 0015).

Offline tests: the migration text, the in-memory repositories and the Supabase idempotency
repository with a fake client.
"""

import hashlib
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from postgrest.exceptions import APIError

from src.app.db.factory import build_memory_repos
from src.app.db.memory import MemoryIdempotencyRepo, MemoryState
from src.app.db.models import (
    NewScheduleEvent,
    NewScript,
    ProfilePatch,
    ProfileUpsert,
    ScheduleEventPatch,
    ScriptPatch,
    StorageError,
)
from src.app.db.supabase_repo import SupabaseIdempotencyRepo

DB = Path(__file__).resolve().parents[2] / "db"
MIGRATION = DB / "migration_main" / "0015_idempotency_and_versions.sql"
HASH = hashlib.sha256(b"POST /api/scripts {}").hexdigest()
USER = uuid4()


# ---------- migration text ----------


def test_migration_is_rerunnable_and_complete():
    data = MIGRATION.read_bytes()
    assert not data.startswith(b"\xef\xbb\xbf")
    sql = MIGRATION.read_text(encoding="utf-8")
    assert re.search(r"(?m)^-- Applied: \S", sql)  # where and when it last ran, or "not yet run"
    assert "create table if not exists public.idempotency_keys" in sql
    assert "primary key (user_id, key)" in sql
    assert "enable row level security" in sql
    assert "cron.unschedule('purge_idempotency_keys')" in sql
    assert "interval '24 hours'" in sql
    for table in ("profiles", "scripts", "schedule_events"):
        assert f"alter table public.{table}" in sql
        assert f"drop trigger if exists {table}_bump_version on public.{table};" in sql
        assert f"create trigger {table}_bump_version" in sql
    assert "add column if not exists version integer not null default 1" in sql
    assert "new.version := old.version + 1" in sql


# ---------- row versions in the memory repositories ----------


def test_profile_version_rises_on_every_kind_of_update():
    repos = build_memory_repos()
    row = repos.profiles.upsert_profile(USER, ProfileUpsert(display_name="A", target_accent="us"))
    assert row.version == 1
    steps = [
        lambda: repos.profiles.update_profile(USER, ProfilePatch(display_name="B")),
        lambda: repos.profiles.set_consent(USER, True),
        lambda: repos.profiles.set_avatar_path(USER, None),
        lambda: repos.profiles.merge_preferences(USER, {"email_reminders": False}),
        lambda: repos.profiles.upsert_profile(
            USER, ProfileUpsert(display_name="C", target_accent="us")
        ),
    ]
    for expected, step in enumerate(steps, start=2):
        assert step().version == expected
    assert repos.profiles.get_profile(USER).version == 6


def test_script_version_rises_on_update_only():
    repos = build_memory_repos()
    row = repos.scripts.create_script(USER, NewScript(title="T", body="Hello.", content_hash="h1"))
    assert row.version == 1
    renamed = repos.scripts.update_script(USER, row.id, ScriptPatch(title="T2"))
    assert renamed.version == 2
    assert repos.scripts.get_script(USER, row.id).version == 2


def test_schedule_event_version_rises_on_update_and_split():
    repos = build_memory_repos()
    event = repos.schedule.create_event(
        USER,
        NewScheduleEvent(
            start_date=date(2026, 12, 1),
            all_day=False,
            start_time=time(19, 30),
            timezone="Asia/Ho_Chi_Minh",
            category="any",
            color="lime",
            script_kind="free",
            repeat_kind="daily",
            end_kind="never",
        ),
    )
    assert event.version == 1
    updated = repos.schedule.update_event(USER, event.id, ScheduleEventPatch(color="sky"))
    assert updated.version == 2
    old, *_ = repos.schedule.split_event(USER, event.id, date(2026, 12, 5), None)
    assert old.version == 3


# ---------- idempotency keys (memory) ----------


def test_memory_claim_is_new_once_then_returns_the_stored_row():
    repo = MemoryIdempotencyRepo(MemoryState())
    assert repo.claim(USER, "key-00001", HASH) is None
    again = repo.claim(USER, "key-00001", HASH)
    assert again.status == "pending"
    repo.complete(USER, "key-00001", 201, {"id": "x"})
    done = repo.claim(USER, "key-00001", HASH)
    assert (done.status, done.response_status, done.response) == ("done", 201, {"id": "x"})


def test_memory_keys_of_two_users_do_not_meet():
    repo = MemoryIdempotencyRepo(MemoryState())
    assert repo.claim(USER, "key-00001", HASH) is None
    assert repo.claim(uuid4(), "key-00001", HASH) is None


def test_memory_release_forgets_pending_but_keeps_done():
    repo = MemoryIdempotencyRepo(MemoryState())
    repo.claim(USER, "key-00001", HASH)
    repo.release(USER, "key-00001")
    assert repo.claim(USER, "key-00001", HASH) is None   # a retry may run
    repo.complete(USER, "key-00001", 200, {})
    repo.release(USER, "key-00001")
    assert repo.claim(USER, "key-00001", HASH).status == "done"


def test_memory_keys_expire_after_24_hours():
    now = [datetime(2026, 12, 1, tzinfo=UTC)]
    repo = MemoryIdempotencyRepo(MemoryState(), now=lambda: now[0])
    repo.claim(USER, "key-00001", HASH)
    repo.complete(USER, "key-00001", 200, {})
    now[0] += timedelta(hours=23, minutes=59)
    assert repo.claim(USER, "key-00001", HASH) is not None
    now[0] += timedelta(minutes=1)
    assert repo.claim(USER, "key-00001", HASH) is None   # purged, like the pg_cron job


def test_memory_repos_include_the_idempotency_repo():
    assert isinstance(build_memory_repos().idempotency, MemoryIdempotencyRepo)


# ---------- idempotency keys (Supabase, fake client) ----------


def _stored_row(status="done"):
    return {
        "user_id": str(USER),
        "key": "key-00001",
        "request_hash": HASH,
        "status": status,
        "response_status": 201 if status == "done" else None,
        "response": {"id": "x"} if status == "done" else None,
        "created_at": "2026-12-01T00:00:00+00:00",
    }


def test_supabase_claim_inserts_a_new_key():
    client = MagicMock()
    repo = SupabaseIdempotencyRepo(client)
    assert repo.claim(USER, "key-00001", HASH) is None
    client.table.assert_called_with("idempotency_keys")
    inserted = client.table.return_value.insert.call_args.args[0]
    assert inserted == {"user_id": str(USER), "key": "key-00001", "request_hash": HASH}


def test_supabase_claim_returns_the_stored_row_on_conflict():
    client = MagicMock()
    table = client.table.return_value
    table.insert.return_value.execute.side_effect = APIError(
        {"code": "23505", "message": "duplicate key"}
    )
    select = table.select.return_value.eq.return_value.eq.return_value.limit.return_value
    select.execute.return_value = MagicMock(data=[_stored_row()])
    record = SupabaseIdempotencyRepo(client).claim(USER, "key-00001", HASH)
    assert (record.status, record.response_status) == ("done", 201)


def test_supabase_release_deletes_only_pending():
    client = MagicMock()
    SupabaseIdempotencyRepo(client).release(USER, "key-00001")
    chain = client.table.return_value.delete.return_value
    chain.eq.assert_called_with("user_id", str(USER))
    chain.eq.return_value.eq.return_value.eq.assert_called_with("status", "pending")


@pytest.mark.parametrize("status_code", [200, 201, 204])
def test_supabase_complete_stores_the_answer(status_code):
    client = MagicMock()
    SupabaseIdempotencyRepo(client).complete(USER, "key-00001", status_code, {"ok": True})
    values = client.table.return_value.update.call_args.args[0]
    assert values == {"status": "done", "response_status": status_code, "response": {"ok": True}}


def test_memory_concurrent_stale_takeovers_have_one_winner():
    now = [datetime(2026, 12, 1, tzinfo=UTC)]
    repo = MemoryIdempotencyRepo(MemoryState(), now=lambda: now[0])
    repo.claim(USER, "key-00001", HASH)
    now[0] += timedelta(seconds=31)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: repo.claim(USER, "key-00001", HASH), range(2)))
    assert sum(row is None for row in results) == 1
    assert next(row for row in results if row is not None).status == "pending"


def test_supabase_ambiguous_insert_and_conditional_takeover():
    client = MagicMock()
    table = client.table.return_value
    table.insert.return_value.execute.side_effect = OSError("disconnected")
    select = table.select.return_value.eq.return_value.eq.return_value.limit.return_value
    row = _stored_row("pending")
    row["created_at"] = datetime.now(UTC).isoformat()
    select.execute.return_value = MagicMock(data=[row])
    repo = SupabaseIdempotencyRepo(client)
    assert repo.claim(USER, "key-00001", HASH).status == "pending"
    row["created_at"] = (datetime.now(UTC) - timedelta(seconds=31)).isoformat()
    update = table.update.return_value.eq.return_value.eq.return_value.eq.return_value
    update = update.lt.return_value
    update.execute.return_value = MagicMock(data=[row])
    assert repo.claim(USER, "key-00001", HASH) is None
    update.execute.return_value = MagicMock(data=[])
    row["status"] = "done"
    select.execute.side_effect = [MagicMock(data=[{**row, "status": "pending"}]),
                                  MagicMock(data=[row])]
    assert repo.claim(USER, "key-00001", HASH).status == "done"


def test_supabase_ambiguous_insert_without_row_raises():
    client = MagicMock()
    table = client.table.return_value
    table.insert.return_value.execute.side_effect = OSError("disconnected")
    select = table.select.return_value.eq.return_value.eq.return_value.limit.return_value
    select.execute.return_value = MagicMock(data=[])
    with pytest.raises(StorageError):
        SupabaseIdempotencyRepo(client).claim(USER, "key-00001", HASH)

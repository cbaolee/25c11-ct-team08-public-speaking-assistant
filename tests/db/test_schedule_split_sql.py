"""Static checks for the Schedule split migration."""

import re
from pathlib import Path

DB = Path(__file__).resolve().parents[2] / "db"


def test_split_migration_copies_reminders():
    path = DB / "migration_main" / "0014_split_keeps_reminders.sql"
    data = path.read_bytes()
    assert not data.startswith(b"\xef\xbb\xbf")
    sql = path.read_text(encoding="utf-8")
    assert re.search(r"(?m)^-- Applied: \S", sql)  # where and when it last ran, or "not yet run"
    assert re.search(
        r"insert into public\.schedule_reminders\s*\([^;]+?\)\s*"
        r"select n\.id, r\.occ_day, r\.status, r\.attempted_at, r\.sent_at\s*"
        r"from public\.schedule_reminders r\s*"
        r"where r\.event_id = p_event_id and r\.occ_day >= n\.start_date\s*"
        r"on conflict do nothing",
        sql,
        re.IGNORECASE,
    )

"""Static checks for the Weekly Report pg_cron migration (0017)."""

import re
from pathlib import Path

DB = Path(__file__).resolve().parents[2] / "db"


def test_weekly_cron_migration_is_rerunnable_and_uses_vault():
    path = DB / "migration_main" / "0017_weekly_report_cron.sql"
    data = path.read_bytes()
    assert not data.startswith(b"\xef\xbb\xbf")
    sql = path.read_text(encoding="utf-8")

    assert re.search(r"(?m)^-- Applied: \S", sql)  # where and when it last ran, or "not yet run"
    assert "create extension if not exists pg_cron" in sql
    assert "create extension if not exists pg_net" in sql
    assert "cron.unschedule('weekly_reports')" in sql
    assert "'*/10 * * * 1,2'" in sql  # Monday and Tuesday, every ten minutes
    assert "/internal/weekly-reports/run" in sql
    assert "X-Cron-Secret" in sql
    assert "timeout_milliseconds := 120000" in sql
    assert "name = 'schedule_app_url'" in sql
    assert "name = 'schedule_cron_secret'" in sql

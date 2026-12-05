"""Static checks for the Monthly and Overview Report migrations (0018, 0019)."""

import re
from pathlib import Path

DB = Path(__file__).resolve().parents[2] / "db" / "migration_main"


def _sql(name: str) -> str:
    path = DB / name
    assert not path.read_bytes().startswith(b"\xef\xbb\xbf")
    sql = path.read_text(encoding="utf-8")
    assert re.search(r"(?m)^-- Applied: \S", sql)
    return sql


def test_period_table_keeps_one_overview_and_one_month():
    sql = _sql("0018_period_reports.sql")
    assert "create table if not exists public.period_reports" in sql
    assert "unique (user_id, kind, period_start)" in sql
    assert "on public.period_reports(user_id) where kind = 'overview'" in sql
    assert "enable row level security" in sql
    assert "create or replace function public.monthly_report_candidates(" in sql
    assert "from public, anon, authenticated" in sql


def test_monthly_cron_migration_is_rerunnable_and_uses_vault():
    sql = _sql("0019_monthly_report_cron.sql")
    assert "cron.unschedule('monthly_reports')" in sql
    assert "'*/10 * 28-31,1,2 * *'" in sql  # around the month end, every ten minutes
    assert "/internal/monthly-reports/run" in sql
    assert "X-Cron-Secret" in sql
    assert "name = 'schedule_app_url'" in sql
    assert "name = 'schedule_cron_secret'" in sql

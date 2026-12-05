"""[weekly_report] in app_constants.toml: WEEKLY_MODEL default and override, and /api/config."""

from fastapi.testclient import TestClient

from src.app import main
from src.app.config import Settings
from src.app.constants import CONSTANTS

WEEKLY = CONSTANTS["weekly_report"]


def test_weekly_model_defaults_to_the_coach_model(monkeypatch):
    monkeypatch.delenv("WEEKLY_MODEL", raising=False)
    monkeypatch.setenv("CEREBRAS_MODEL", "coach-model")
    monkeypatch.setenv("CEREBRAS_FALLBACK_MODEL_1", "backup-model")
    settings = Settings(_env_file=None)
    assert settings.weekly_model == WEEKLY["weekly_model"] == ""
    assert settings.weekly_model_list() == ["coach-model", "backup-model"]


def test_weekly_model_env_wins(monkeypatch):
    monkeypatch.setenv("WEEKLY_MODEL", "  weekly-model ")
    monkeypatch.setenv("CEREBRAS_MODEL", "coach-model")
    monkeypatch.setenv("CEREBRAS_FALLBACK_MODEL_1", "weekly-model")
    settings = Settings(_env_file=None)
    assert settings.weekly_model == "weekly-model"
    assert settings.weekly_model_list() == ["weekly-model"]


def test_no_model_gives_an_empty_list(monkeypatch):
    for name in ("WEEKLY_MODEL", "CEREBRAS_MODEL", "CEREBRAS_FALLBACK_MODEL_1"):
        monkeypatch.setenv(name, "")
    assert Settings(_env_file=None).weekly_model_list() == []


def test_limits_are_consistent():
    assert 1 <= WEEKLY["plan_min_sessions"] <= WEEKLY["plan_max_sessions"] <= 7
    assert WEEKLY["max_recent_sessions"] <= WEEKLY["max_sessions_read"]
    assert WEEKLY["min_sessions_last_week"] >= 1
    assert WEEKLY["wpm_low"] < WEEKLY["wpm_high"]
    assert WEEKLY["part_good_min"] == CONSTANTS["web"]["part_good_min"]
    assert 0 <= WEEKLY["plan_default_hour"] <= 23
    assert WEEKLY["batch_size"] >= 1 and WEEKLY["keep_weeks"] >= 2


def test_api_config_sends_weekly_limits_without_secrets():
    body = TestClient(main.app).get("/api/config").json()
    assert body["weekly_report"] == {
        key: WEEKLY[key]
        for key in ("min_sessions_last_week", "max_recent_sessions", "max_practice_next",
                    "plan_max_sessions", "keep_weeks", "page_size")
    }
    assert "weekly_model" not in body["weekly_report"]

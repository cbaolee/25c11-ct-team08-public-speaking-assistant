"""[help] in app_constants.toml: HELP_MODEL default and override, and the limits in /api/config."""

from fastapi.testclient import TestClient

from src.app import main
from src.app.config import Settings
from src.app.constants import CONSTANTS


def test_help_model_defaults_to_toml(monkeypatch):
    monkeypatch.delenv("HELP_MODEL", raising=False)
    assert Settings(_env_file=None).help_model == CONSTANTS["help"]["help_model"]


def test_help_model_env_wins(monkeypatch):
    monkeypatch.setenv("HELP_MODEL", "  llama-3.1-8b-instant ")
    assert Settings(_env_file=None).help_model == "llama-3.1-8b-instant"


def test_empty_help_model_falls_back_to_toml(monkeypatch):
    monkeypatch.setenv("HELP_MODEL", "")
    assert Settings(_env_file=None).help_model == CONSTANTS["help"]["help_model"]


def test_api_config_sends_help_limits_without_secrets():
    body = TestClient(main.app).get("/api/config").json()
    help_cfg = CONSTANTS["help"]
    assert body["help"] == {
        "messages_per_day": help_cfg["messages_per_day"],
        "messages_per_minute": help_cfg["messages_per_minute"],
        "message_max_chars": help_cfg["message_max_chars"],
        "history_turns": help_cfg["history_turns"],
        "history_message_max_chars": help_cfg["history_message_max_chars"],
    }
    assert "help_model" not in body["help"]

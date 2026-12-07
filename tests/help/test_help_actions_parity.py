"""Nav Chips: the server's ALLOWED_ACTIONS and the client's HELP_ACTIONS have the same ids,
and every chip label is a text of i18n.js."""

import re
from pathlib import Path

from src.app.help.actions import ALLOWED_ACTIONS
from tests.help.kb_sources import i18n_has

HELP_ACTIONS_JS = Path(__file__).resolve().parents[2] / "src/web/static/js/help_actions.js"
_ENTRY = re.compile(r"^\s*'([a-z_:]+)': \{ label: '([A-Za-z.]+)'", re.M)


def _client_actions() -> dict[str, str]:
    return dict(_ENTRY.findall(HELP_ACTIONS_JS.read_text(encoding="utf-8")))


def test_server_and_client_know_the_same_action_ids():
    assert set(_client_actions()) == set(ALLOWED_ACTIONS)


def test_every_chip_label_is_an_i18n_text():
    missing = {a: label for a, label in _client_actions().items() if not i18n_has(label)}
    assert not missing


def test_i18n_reader_follows_nested_objects():
    assert i18n_has("help.act.home")
    assert i18n_has("schedule.todayPanel.checkIn")
    assert not i18n_has("help.act")
    assert not i18n_has("help.act.nope")
    assert not i18n_has("schedule.todayPanel.states")

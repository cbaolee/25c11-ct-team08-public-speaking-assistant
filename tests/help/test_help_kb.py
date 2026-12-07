"""Help KB: the files follow the format and match the app (glossary, i18n.js, actions)."""

from pathlib import Path

import numpy as np
import pytest

from src.app.help.actions import ALLOWED_ACTIONS
from src.app.help.kb import HelpIndex, HelpKbError, load_kb, parse_entry, plain_text
from tests.help.kb_sources import glossary_names, glossary_screens, i18n_has

ENTRIES = load_kb()


def test_ids_are_unique():
    ids = [e.id for e in ENTRIES]
    assert len(ids) == len(set(ids))


def test_every_action_is_allowed():
    bad = {(e.id, a) for e in ENTRIES for a in e.actions if a not in ALLOWED_ACTIONS}
    assert not bad, f"actions not in ALLOWED_ACTIONS: {sorted(bad)}"


def test_every_screen_is_in_the_glossary():
    names = glossary_names()
    bad = {(e.id, s) for e in ENTRIES for s in e.screens if s not in names}
    assert not bad, f"screens missing from naming_glossary.md: {sorted(bad)}"


def test_every_glossary_screen_has_an_entry():
    covered = {s for e in ENTRIES for s in e.screens}
    missing = glossary_screens() - covered
    assert not missing, f"no Help KB entry for: {sorted(missing)}"


def test_every_i18n_key_exists():
    bad = {(e.id, k) for e in ENTRIES for k in e.i18n_keys if not i18n_has(k)}
    assert not bad, f"keys missing from i18n.js: {sorted(bad)}"


def test_i18n_reader_finds_real_and_rejects_made_up_keys():
    assert i18n_has("nav.practice")
    assert i18n_has("schedule.newEvent")  # TEXT.schedule = { ... } after the main object
    assert i18n_has("schedule.todayPanel.checkIn")
    assert not i18n_has("nav.nope")
    assert not i18n_has("home")
    assert not i18n_has("script.regenCooldownReplies")  # an array, not a text


def test_glossary_screens_include_main_screens_and_popups():
    screens = glossary_screens()
    assert {"Home", "Practice", "Settings Modal", "Word Coach"} <= screens


def _write(tmp_path: Path, name: str, text: str) -> Path:
    path = tmp_path / name
    path.write_text(text, encoding="utf-8")
    return path


def test_parse_entry_reads_every_field(tmp_path):
    text = (
        "---\nid: demo\nquestions:\n  - How?\n  - Why?\nactions: [open_home, open_practice]\n"
        "screens: [Home]\ncontext: [latest_sessions]\n---\n\nPress {{t:nav.home}}.\n"
    )
    entry = parse_entry(text, _write(tmp_path, "demo.md", text))
    assert entry.questions == ("How?", "Why?")
    assert entry.actions == ("open_home", "open_practice")
    assert entry.context == ("latest_sessions",)
    assert entry.body == "Press {{t:nav.home}}."
    assert entry.i18n_keys == {"nav.home"}


@pytest.mark.parametrize(
    "text",
    [
        "id: demo\n",
        "---\nid: demo\nquestions:\n  - How?\n",
        "---\nid: other\nquestions:\n  - How?\n---\nAnswer",
        "---\nid: demo\n---\nAnswer",
        "---\nid: demo\nquestions:\n  - How?\n---\n",
        "---\nid: demo\nquestions:\n  - How?\ncolour: red\n---\nAnswer",
        "---\nid: demo\nquestions:\n  - How?\ncontext: [weather]\n---\nAnswer",
        "---\nid: demo\nquestions:\n  - How?\nactions: open_home\n---\nAnswer",
    ],
)
def test_parse_entry_rejects_bad_files(tmp_path, text):
    with pytest.raises(HelpKbError):
        parse_entry(text, _write(tmp_path, "demo.md", text))


def test_plain_text_keeps_the_last_key_part():
    assert plain_text("Press {{t:practice.evaluate}} now") == "Press evaluate now"


def _bag_encoder(texts):
    """Tiny deterministic encoder: normalised counts of a few words."""
    vocab = ["script", "record", "password", "score", "weather"]
    rows = []
    for text in texts:
        words = text.lower().split()
        row = np.array([sum(w.startswith(v) for w in words) for v in vocab], dtype=np.float32)
        norm = np.linalg.norm(row)
        rows.append(row / norm if norm else row)
    return np.stack(rows)


def test_search_ranks_by_best_question():
    by_id = {e.id: e for e in ENTRIES}
    index = HelpIndex([by_id["make_script"], by_id["change_password"]], _bag_encoder)
    matches = index.search("change my password please", 2)
    assert matches[0].entry.id == "change_password"
    assert matches[0].score == pytest.approx(1.0)
    assert len(matches) == 2


def test_word_overlap_search_without_encoder():
    index = HelpIndex(ENTRIES, None)
    assert not index.semantic
    best = index.search("How do I change my password?", 1)[0]
    assert best.entry.id == "change_password"
    assert index.search("???", 1)[0].score == 0

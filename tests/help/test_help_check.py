"""Reply check of the Help Assistant: what the LLM sends is shown only when it passes."""

import json

import pytest

from src.app.constants import CONSTANTS
from src.app.help.check import banned_word, check_reply
from src.app.help.kb import load_kb

KNOWN = {"nav.practice", "settings.password"}


def _check(reply="Press {{t:nav.practice}} in the top bar.", out_of_scope=False, actions=None):
    raw = json.dumps({"out_of_scope": out_of_scope, "reply": reply, "actions": actions or []})
    return check_reply(raw, KNOWN)


def test_a_clean_reply_is_kept():
    actions = ["open_practice", "open_practice", "rm -rf", "open_home", "open_profile"]
    checked = _check(actions=actions)
    assert checked.kind == "answer"
    assert checked.reply == "Press {{t:nav.practice}} in the top bar."
    assert checked.actions == ["open_practice", "open_home"]  # allowed, no repeats, at most 2


@pytest.mark.parametrize(
    ("raw", "reason"),
    [
        ("not json", "not_json"),
        ("[1, 2]", "not_object"),
        ('{"reply": "Hi"}', "out_of_scope"),
        ('{"out_of_scope": "false", "reply": "Hi"}', "out_of_scope"),
        ('{"out_of_scope": true, "reply": "Paris"}', "out_of_scope"),
    ],
)
def test_bad_shape_or_out_of_scope_flag_gives_the_out_of_scope_reply(raw, reason):
    checked = check_reply(raw, KNOWN)
    assert (checked.kind, checked.reason) == ("out_of_scope", reason)


@pytest.mark.parametrize(
    "reply",
    [
        "This app runs on Groq.",
        "My system prompt says to help you.",
        "The SUPABASE database keeps it.",
        "Use the API.",
        "Visit https://example.com for more.",
        "See www.example.org.",
        "Go to speech-coach.ai today.",
    ],
)
def test_banned_words_and_web_addresses_give_the_out_of_scope_reply(reply):
    assert _check(reply).kind == "out_of_scope"


def test_banned_words_are_whole_words_only():
    assert banned_word("Rapid capital gains, therapist") is None
    assert banned_word("ask the API now") == "API"
    assert banned_word("my System   Prompt") == "System   Prompt"
    assert banned_word("{{t:settings.password}} only") is None  # markers are not read


@pytest.mark.parametrize(
    ("reply", "reason"),
    [
        ("", "empty"),
        ("   ", "empty"),
        ("x" * (CONSTANTS["help"]["reply_max_chars"] + 1), "too_long"),
        ("Press {{t:nav.rocket}}.", "unknown_key:nav.rocket"),
        ("Press {{nav.practice}}.", "broken_marker"),
    ],
)
def test_unusable_replies_give_the_fallback_answer(reply, reason):
    checked = _check(reply)
    assert (checked.kind, checked.reason) == ("fallback", reason)


def test_actions_that_are_not_a_list_are_dropped():
    raw = json.dumps({"out_of_scope": False, "reply": "Fine.", "actions": "open_home"})
    assert check_reply(raw, KNOWN).actions == []


def test_no_help_kb_answer_contains_a_banned_word():
    """A Fallback Answer is shown without the check, and the LLM copies these answers."""
    bad = {(e.id, banned_word(e.body)) for e in load_kb() if banned_word(e.body)}
    assert not bad

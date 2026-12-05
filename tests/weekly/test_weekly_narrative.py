"""Weekly Report text: the LLM reply check and the rule-based text (narrative.py)."""

import copy

import pytest

from src.app.config import Settings
from src.app.weekly import narrative

STATS = {
    "basis": "last_week",
    "sessions": 4,
    "minutes": 18.5,
    "schedule": {"done": 2, "missed": 1},
    "scores": {
        "overall": 76.2,
        "accuracy": 90.0,
        "fluency": 61.5,
        "pronunciation": 80.0,
        "semantic": 88.0,
    },
    "change": {
        "overall": -3.5,
        "accuracy": 4.0,
        "fluency": -6.0,
        "pronunciation": None,
        "semantic": 0.0,
    },
    "best": {"component": "accuracy", "reason": "improved", "score": 90.0, "change": 4.0},
    "weakest": {"component": "fluency", "score": 61.5},
    "mistake_words": [{"word": "habitat", "count": 3}, {"word": "species", "count": 2}],
    "wpm": {"average": 171.3, "low": 130, "high": 160, "state": "fast"},
    "practice_next": [
        {"id": "missed_words", "action": "open_latest_report"},
        {"id": "slow_down", "action": "open_practice"},
        {"id": "practice_fluency", "action": "open_practice"},
    ],
}
PAYLOAD = narrative.build_payload(STATS)


def _reply(**changes):
    value = {
        "summary": "You practiced 4 times and your average was 76.2.",
        "went_well": "Accuracy went up by 4 points.",
        "needs_work": "Fluency and pacing is at 61.5.",
        "practice_next": [
            {"id": "slow_down", "text": "Read a little slower than 171.3 words per minute."},
            {"id": "missed_words", "text": "Practise habitat and species in Word Coach."},
            {"id": "practice_fluency", "text": "Do a short practice on pacing."},
        ],
    }
    return value | changes


def test_payload_writes_component_names_and_ids():
    assert PAYLOAD["best"]["component"] == "Accuracy"
    assert PAYLOAD["weakest"]["component"] == "Fluency and pacing"
    assert "Clarity and intonation" not in PAYLOAD["change_since_last_report"]
    assert PAYLOAD["practice_next"] == ["missed_words", "slow_down", "practice_fluency"]


def test_a_good_reply_passes_in_code_order():
    value, reason = narrative.check_narrative(_reply(), PAYLOAD)
    assert reason is None
    assert [i["id"] for i in value["practice_next"]] == PAYLOAD["practice_next"]


@pytest.mark.parametrize(
    ("changes", "reason"),
    [
        ({"summary": ""}, "schema"),
        ({"extra": "x"}, "schema"),
        ({"practice_next": [{"id": "slow_down", "text": "Slow down."}]}, "practice_ids"),
        ({"practice_next": [{"id": "open_settings", "text": "x"}] * 3}, "practice_ids"),
        ({"summary": "Your average was 99."}, "stray_number"),
        ({"went_well": "You are now fluent."}, "banned_word"),
        ({"summary": "x" * 400}, "too_long"),
    ],
)
def test_bad_replies_are_refused(changes, reason):
    assert narrative.check_narrative(_reply(**changes), PAYLOAD) == (None, reason)


def test_not_a_dict_is_refused():
    assert narrative.check_narrative(None, PAYLOAD) == (None, "schema")
    assert narrative.check_narrative(["x"], PAYLOAD) == (None, "schema")


def test_rule_text_passes_its_own_check():
    rule = narrative.rule_based_narrative(STATS)
    assert narrative.check_narrative(rule, PAYLOAD)[1] is None
    assert rule["summary"].endswith("You kept 2 of 3 scheduled sessions.")
    assert "average" not in rule["summary"]
    assert rule["went_well"].startswith("Accuracy improved the most")
    assert "habitat, species" in rule["practice_next"][0]["text"]


def test_recent_sessions_rule_text_says_how_many():
    stats = copy.deepcopy(STATS) | {"basis": "recent_sessions", "weakest": None, "best": None}
    stats["change"] = {k: None for k in stats["change"]}
    rule = narrative.rule_based_narrative(stats)
    assert rule["summary"].startswith("Based on your last 4 sessions.")
    assert rule["needs_work"] == "These words were missed most often: habitat, species."


def test_write_narrative_uses_the_llm_reply_when_it_passes():
    value, source = narrative.write_narrative(STATS, None, call=lambda payload, s: _reply())
    assert source == "cerebras" and value["went_well"] == "Accuracy went up by 4 points."


@pytest.mark.parametrize(
    "call",
    [
        lambda payload, s: None,
        lambda payload, s: _reply(summary="Average 12345."),
        lambda payload, s: (_ for _ in ()).throw(RuntimeError("down")),
    ],
)
def test_write_narrative_falls_back_to_rules(call):
    value, source = narrative.write_narrative(STATS, None, call=call)
    assert source == "rule" and value == narrative.rule_based_narrative(STATS)


def test_no_key_or_model_means_no_call(monkeypatch):
    monkeypatch.setenv("CEREBRAS_API_KEYS", "")
    assert narrative.call_cerebras(PAYLOAD, Settings(_env_file=None)) is None


class _Response:
    def __init__(self, status, content=None):
        self.status_code, self.ok, self._content = status, status < 400, content

    def json(self):
        return {"choices": [{"message": {"content": self._content}}]}


def test_call_moves_to_the_next_key_on_quota(monkeypatch):
    monkeypatch.setenv("CEREBRAS_API_KEYS", "k-weekly-1,k-weekly-2")
    monkeypatch.setenv("CEREBRAS_MODEL", "m1")
    monkeypatch.setenv("WEEKLY_MODEL", "")
    keys = []

    def post(url, headers, timeout, json):
        keys.append(headers["Authorization"])
        assert json["model"] == "m1" and json["response_format"] == {"type": "json_object"}
        return _Response(429) if len(keys) == 1 else _Response(200, '{"summary": "ok"}')

    monkeypatch.setattr(narrative.requests, "post", post)
    assert narrative.call_cerebras(PAYLOAD, Settings(_env_file=None)) == {"summary": "ok"}
    assert keys == ["Bearer k-weekly-1", "Bearer k-weekly-2"]

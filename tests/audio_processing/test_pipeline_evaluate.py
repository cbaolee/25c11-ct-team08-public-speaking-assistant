"""Test assembling evaluate_session -> EvaluationResultV2 (ADR-004, step 10c Phase 3).

No real audio, no network, no model download: probe / decode_to_master /
detect_speech / transcribe / scoring._extract_f0 are monkeypatched, encoder is a fake.
Every number is hand-computed (noted in each test), not measured.
"""

import json
import logging
from dataclasses import replace
from pathlib import Path
from uuid import uuid4

import numpy as np
import pytest
from fastapi.testclient import TestClient

import src.app.main as main
from src.app.config import settings
from src.app.db.factory import build_memory_repos, get_repos
from src.app.deps import CurrentUser, get_current_user
from src.audio_processing import pipeline, scoring
from src.audio_processing.contracts import (
    BaselineProfile,
    InsufficientAudio,
    MasterAudio,
    SpeechSegment,
    SttResult,
    VadParams,
    WordTimestamp,
)
from src.audio_processing.result_schema import EvaluationResultV2

SCRIPT = "Good morning my friends."
# Fake F0: (time_s, Hz) pairs spread over a 2.2 s duration. f0_ref = median Hz = 100
# -> ST = [0, 0, 0, 12]; P90 (numpy linear) = 8.4, P10 = 0 -> R_st = 8.4 >= 6 -> P_pitch = 100.
# Times picked mid-cell of 0.1 s: cells 0, 5, 10, 15 (not near cell edges).
F0 = [(0.05, 100.0), (0.55, 100.0), (1.05, 100.0), (1.55, 200.0)]
# Fixed fake loudness series (22 cells = ceil(2.2 / 0.1)), includes None.
LOUDNESS = {
    "start_s": 0.0,
    "step_s": 0.1,
    "values": [None] + [60.0 + i * 0.5 for i in range(20)] + [None],
}


def fake_encode(texts):
    # Every sentence gets the same vector -> cosine = 1.0 -> any sentence with hyp passes.
    return np.array([[1.0, 0.0] for _ in texts])


def w(word, start, end):
    return WordTimestamp(word=word, start_s=start, end_s=end)


GOOD_WORDS = [
    w("Good", 0.0, 0.4),
    w("morning", 0.5, 0.9),
    w("my", 1.0, 1.4),
    w("friends.", 1.5, 2.0),
]
FULL_SEGS = (SpeechSegment(0.0, 2.0),)
PAUSE_SEGS = (SpeechSegment(0.0, 0.95), SpeechSegment(1.75, 3.0))
PAUSE_WORDS = [
    w("Good", 0.0, 0.4),
    w("morning", 0.5, 0.9),
    w("my", 1.8, 2.2),
    w("friends.", 2.3, 2.9),
]


@pytest.fixture
def run(monkeypatch, tmp_path: Path):
    """Build a fake environment then call evaluate_session.

    Returns run(...) -> EvaluationResultV2.
    """

    def _run(
        *,
        words=GOOD_WORDS,
        segments=FULL_SEGS,
        duration=2.2,
        f0=F0,
        baseline=None,
        script=SCRIPT,
        stt_flags=(),
        stt_exc=None,
        loudness=LOUDNESS,
        on_stage=None,
        should_cancel=None,
    ):
        audio = tmp_path / "a.wav"
        audio.write_bytes(b"x")
        master = MasterAudio(path=audio, duration_s=duration, warnings=[])
        monkeypatch.setattr(pipeline, "probe", lambda *a, **k: None)
        monkeypatch.setattr(pipeline, "decode_to_master", lambda *a, **k: master)
        monkeypatch.setattr(pipeline, "detect_speech", lambda *a, **k: list(segments))

        def fake_transcribe(m, *, settings):
            if stt_exc is not None:
                raise stt_exc
            return SttResult(
                transcript=" ".join(x.word for x in words),
                words=list(words),
                provider="deepgram",
                model="nova-2",
                flags=list(stt_flags),
            )

        monkeypatch.setattr(pipeline, "transcribe", fake_transcribe)
        monkeypatch.setattr(scoring, "_extract_f0", lambda m: list(f0))
        monkeypatch.setattr(pipeline, "loudness_series", lambda m, *a, **k: loudness)
        callbacks = {}
        if on_stage is not None:
            callbacks["on_stage"] = on_stage
        if should_cancel is not None:
            callbacks["should_cancel"] = should_cancel
        return pipeline.evaluate_session(
            audio, script, baseline, vad_params=VadParams(), encode=fake_encode, **callbacks
        )

    return _run


ALL_KEYS = set(EvaluationResultV2.model_fields)


def test_ok_full_hand_calculation(run):
    r = run()
    assert r.status == "ok" and r.reason is None
    # round-trip JSON
    assert EvaluationResultV2.model_validate_json(r.model_dump_json()) == r
    assert set(r.model_dump()) == ALL_KEYS
    assert r.schema_version == "2.1"
    # A = 100 (4/4 equal), P_clarity = 100 (no near-miss)
    assert r.components["accuracy"] == 100.0
    assert r.subscores["p_clarity"] == 100.0
    # span = 2.0 - 0.0 = 2 s, 4 words -> WPM 120 -> f_wpm = 100 - 2.5 * 10 = 75
    assert r.fluency_detail["wpm"] == pytest.approx(120.0)
    assert r.subscores["f_wpm"] == pytest.approx(75.0)
    # no pause, no filler -> 100, 100; F = (75 + 100 + 100) / 3
    assert r.subscores["f_pause"] == 100.0 and r.subscores["f_filler"] == 100.0
    assert r.components["fluency"] == pytest.approx(275.0 / 3.0)
    # pitch: R_st = 8.4 -> 100; P = 0.5 * 100 + 0.5 * 100
    assert r.pitch_detail["range_semitones"] == pytest.approx(8.4)
    assert r.pitch_detail["f0_ref_hz"] == pytest.approx(100.0)
    assert r.pitch_detail["f0_ref_source"] == "session"
    # contour_st: 22 cells, frames in cells 0, 5, 10 (ST 0)
    # and cell 15 (ST 12 = 12*log2(200/100)); rest None
    cs = r.pitch_detail["contour_st"]
    assert cs["start_s"] == 0.0 and cs["step_s"] == 0.1 and len(cs["values"]) == 22
    assert [i for i, v in enumerate(cs["values"]) if v is not None] == [0, 5, 10, 15]
    assert cs["values"][0] == pytest.approx(0.0) and cs["values"][15] == pytest.approx(12.0)
    assert r.subscores["p_pitch"] == 100.0 and r.components["pronunciation"] == 100.0
    # S: one sentence, cosine 1.0 -> 100
    assert r.components["semantic"] == 100.0
    assert len(r.sentences) == 1 and r.sentences[0].passed is True
    # Overall = 0.4*100 + 0.3*(275/3) + 0.2*100 + 0.1*100 = 97.5
    assert r.overall == pytest.approx(97.5)
    assert r.label == "Excellent"
    assert r.accuracy_detail == {
        "n_ref": 4,
        "n_sub": 0,
        "n_del": 0,
        "n_ins": 0,
        "n_near_miss": 0,
        "n_homophone": 0,
        "n_oov": 0,
    }
    assert [it.status for it in r.alignment] == ["equal"] * 4
    assert r.pauses == [] and r.fillers == []
    assert r.audio == {"duration_s": 2.2, "voiced_ratio": pytest.approx(2.0 / 2.2)}
    assert r.stt == {"provider": "deepgram", "model": "nova-2"}
    assert r.flags == ["no_baseline"]
    assert r.baseline is None
    assert r.warnings == []
    assert r.display_only == {"loudness_db": LOUDNESS, "loudness_ref_db": None}


def test_baseline_merged_and_used(run):
    base = BaselineProfile(
        median_pause_s=0.4,
        hesitation_threshold_s=0.9,
        median_f0_hz=100.0,
        mean_loudness_db=62.5,
        flags=["baseline_pause_unreliable"],
    )
    # silence 0.95 -> 1.75 (0.8 s long) after "morning" (no punctuation): PAUSE_SEGS/PAUSE_WORDS
    r = run(baseline=base, segments=PAUSE_SEGS, words=PAUSE_WORDS, duration=3.0)
    assert r.flags == ["baseline_pause_unreliable"]  # no no_baseline
    assert r.pitch_detail["f0_ref_source"] == "baseline"
    assert r.display_only["loudness_ref_db"] == 62.5
    assert r.fluency_detail["pause_threshold_s"] == 0.9
    assert r.baseline == {"used": True, "median_pause_s": 0.4, "hesitation_threshold_s": 0.9}
    # 0.8 s < threshold 0.9 -> natural, not hesitation
    assert [p.kind for p in r.pauses] == ["natural"]
    assert r.pauses[0].after_ref_index == 1
    assert r.fluency_detail["hesitation_count"] == 0


def test_default_threshold_without_baseline_makes_hesitation(run):
    r = run(segments=PAUSE_SEGS, words=PAUSE_WORDS, duration=3.0)
    assert r.fluency_detail["pause_threshold_s"] == 0.7
    assert [p.kind for p in r.pauses] == ["hesitation"]
    assert r.fluency_detail["hesitation_count"] == 1
    assert r.fluency_detail["forgot_word_count"] == 0
    # span = 2.9 s; H = 1 / (2.9 / 60) = 20.69 -> f_pause = clamp(100 - 20 * 19.69) = 0
    assert r.fluency_detail["hesitations_per_min"] == pytest.approx(60.0 / 2.9)
    assert r.subscores["f_pause"] == 0.0


def test_insufficient_low_voiced_ratio(run):
    # stt_exc=AssertionError: if the pipeline wrongly calls STT the test fails
    # (STT is ruled out earlier).
    r = run(
        segments=(SpeechSegment(0.0, 1.0),),
        duration=10.0,
        stt_exc=AssertionError("STT must not be called when voiced is low"),
    )  # 10% voiced
    assert r.status == "insufficient_audio" and r.reason == "low_voiced_ratio"
    assert r.stt is None
    assert r.overall is None and r.label is None
    assert all(v is None for v in r.components.values()) and len(r.components) == 4
    assert all(v is None for v in r.subscores.values()) and len(r.subscores) == 5
    assert set(r.accuracy_detail) == {
        "n_ref",
        "n_sub",
        "n_del",
        "n_ins",
        "n_near_miss",
        "n_homophone",
        "n_oov",
    }
    assert all(v is None for v in r.accuracy_detail.values())
    assert all(v is None for v in r.fluency_detail.values())
    assert r.alignment == [] and r.pauses == [] and r.fillers == [] and r.sentences == []
    assert r.audio == {"duration_s": 10.0, "voiced_ratio": pytest.approx(0.1)}
    assert "0.0" not in json.dumps(r.model_dump(mode="json")["components"])
    assert EvaluationResultV2.model_validate_json(r.model_dump_json()) == r


def test_insufficient_no_segments_voiced_ratio_zero(run):
    r = run(segments=(), duration=5.0)
    assert r.reason == "low_voiced_ratio" and r.audio["voiced_ratio"] == 0.0


@pytest.mark.parametrize("words", [[], [w("um", 0.0, 0.3), w("Uh", 0.5, 0.8)]])
def test_empty_transcript(run, words):
    r = run(words=words)
    assert r.status == "insufficient_audio" and r.reason == "empty_transcript"
    assert r.stt == {"provider": "deepgram", "model": "nova-2"}
    assert r.overall is None and r.label is None
    assert all(v is None for v in r.components.values())


def test_empty_transcript_from_stt_exception(run):
    r = run(stt_exc=InsufficientAudio("STT returned empty transcript"))
    assert r.status == "insufficient_audio" and r.reason == "empty_transcript"
    assert r.stt is None  # OPTIONAL: no provider/model when transcribe raises


def test_under_two_words_gives_null_fluency_and_overall(run):
    r = run(
        script="Hello world.",
        words=[w("hello", 0.0, 0.5)],
        segments=(SpeechSegment(0.0, 0.6),),
        duration=1.0,
    )
    assert r.status == "ok"
    assert r.subscores["f_wpm"] is None and r.subscores["f_pause"] is None
    assert r.components["fluency"] is None
    assert r.overall is None and r.label is None
    assert r.fluency_detail["wpm"] is None and r.fluency_detail["hesitations_per_min"] is None
    # other components still scored: "world" is del -> A = 50
    assert r.components["accuracy"] == 50.0


def test_no_f0(run):
    r = run(f0=[])
    assert r.subscores["p_pitch"] is None and r.components["pronunciation"] is None
    assert "no_f0" in r.flags
    assert r.pitch_detail["f0_ref_hz"] is None and r.pitch_detail["range_semitones"] is None
    assert r.overall is None and r.label is None
    assert r.components["accuracy"] == 100.0  # other components unaffected


def test_stt_filler_listed_but_not_in_alignment(run):
    words = [
        w("Good", 0.0, 0.4),
        w("um", 0.45, 0.55),
        w("morning", 0.6, 1.0),
        w("my", 1.1, 1.5),
        w("friends.", 1.6, 2.0),
    ]
    r = run(words=words)
    assert len(r.fillers) == 1
    f = r.fillers[0]
    assert (f.source, f.text, f.start_s, f.end_s) == ("stt", "um", 0.45, 0.55)
    assert f.after_ref_index == 0  # word heard right before: "Good"
    assert all(it.hyp_word != "um" for it in r.alignment)
    assert r.accuracy_detail["n_ins"] == 0
    # 4 real words, 1 filler -> R = 25% -> F_filler = clamp(100 * (10 - 25) / 8) = 0
    assert r.fluency_detail["filler_count"] == 1
    assert r.fluency_detail["filler_pct"] == pytest.approx(25.0)
    assert r.subscores["f_filler"] == 0.0
    assert r.fluency_detail["wpm"] == pytest.approx(120.0)  # filler not counted in WPM (D4)


def test_vad_only_filler(run):
    r = run(segments=(SpeechSegment(0.0, 2.0), SpeechSegment(2.6, 2.9)), duration=3.0)
    assert [(f.source, f.text, f.start_s, f.after_ref_index) for f in r.fillers] == [
        ("vad", None, 2.6, 3)
    ]
    # pause 2.0 -> 2.6 comes after "friends." (has punctuation) -> punctuation
    assert [p.kind for p in r.pauses] == ["punctuation"]


def test_stt_flags_are_merged_in_order_without_duplicates(run):
    r = run(stt_flags=["filler_from_vad_only"])
    assert r.flags == ["filler_from_vad_only", "no_baseline"]


# ---- API ----


def _minimal_result() -> EvaluationResultV2:
    return EvaluationResultV2(
        schema_version="2.1",
        status="insufficient_audio",
        reason="low_voiced_ratio",
        overall=None,
        label=None,
        components={},
        subscores={},
        accuracy_detail={},
        fluency_detail={},
        pitch_detail={},
        audio={"duration_s": 1.0, "voiced_ratio": 0.0},
        baseline=None,
        alignment=[],
        pauses=[],
        fillers=[],
        sentences=[],
        stt=None,
        flags=["no_baseline"],
        warnings=[],
        display_only={"loudness_db": None, "loudness_ref_db": None},
    )


@pytest.fixture(autouse=True)
def _signed_in_user():
    user_id = uuid4()
    main.app.dependency_overrides[get_current_user] = lambda: CurrentUser(id=user_id)
    main.app.dependency_overrides[get_repos] = build_memory_repos
    yield
    main.app.dependency_overrides.clear()


def _post_eval(monkeypatch, baseline_profile: str | None, captured: dict):
    def fake(audio_path, script, baseline, *, vad_params, on_stage=None, should_cancel=None):
        captured["baseline"] = baseline
        return _minimal_result()

    monkeypatch.setattr(main, "evaluate_session", fake)
    # Only checks the returned JSON shape;
    # baseline (required) is tested in tests/test_api_evaluate.py
    monkeypatch.setattr(settings, "baseline_required", False)
    data = {"script": "Hello."}
    if baseline_profile is not None:
        data["baseline_profile"] = baseline_profile
    client = TestClient(main.app)
    response = client.post(
        "/api/evaluate", files={"audio": ("a.wav", b"x", "audio/wav")}, data=data
    )
    assert response.status_code == 202
    job = client.get(f"/api/evaluate/{response.json()['job_id']}")
    assert job.json()["status"] == "done"
    import httpx

    return httpx.Response(200, json=job.json()["result"])


def test_api_evaluate_returns_v2_json(monkeypatch):
    cap: dict = {}
    r = _post_eval(monkeypatch, None, cap)
    assert r.status_code == 200
    assert EvaluationResultV2.model_validate(r.json()).schema_version == "2.1"
    assert cap["baseline"] is None


# ---- Added (review step 10): numbers below are hand-computed, not measured ----


def test_align_called_once(run, monkeypatch):
    calls = []
    real_align = pipeline.align

    def counting(*a, **k):
        calls.append(1)
        return real_align(*a, **k)

    monkeypatch.setattr(pipeline, "align", counting)
    run()
    assert len(calls) == 1


def test_non_trivial_encoder_second_sentence_fails(run, monkeypatch):
    # Two sentences: "Good morning." / "See you." Both spoken, 4 words in 2.0 s (WPM 120, f_wpm 75).
    words = [w("Good", 0.0, 0.4), w("morning.", 0.5, 0.9), w("See", 1.0, 1.4), w("you.", 1.5, 2.0)]
    calls = []

    def encode(texts):
        # Call 1 = ref sentences, call 2 = hyp sentences (see score_sentences).
        calls.append(list(texts))
        if len(calls) == 1:
            return np.array([[1.0, 0.0]] * len(texts))
        # hyp sentence 1: same direction as ref (cosine 1.0).
        # hyp sentence 2: [0.6, 0.8] -> cosine 0.6 < 0.82.
        return np.array([[1.0, 0.0], [0.6, 0.8]])

    r = _run_with_encoder(
        run, monkeypatch, words=words, script="Good morning. See you.", encode=encode
    )
    assert [s.passed for s in r.sentences] == [True, False]
    assert r.sentences[1].cosine == pytest.approx(0.6)
    # hyp_text comes from alignment: the sentence's hyp_words (normalized, from STT)
    assert r.sentences[0].hyp_text == calls[1][0]
    assert r.sentences[1].hyp_text == calls[1][1]
    assert r.sentences[1].hyp_text.lower().replace(".", "") == "see you"
    # S = 50. Overall = 0.4*100 + 0.3*(275/3) + 0.2*100 + 0.1*50 = 40 + 27.5 + 20 + 5 = 92.5
    assert r.components["semantic"] == 50.0
    assert r.overall == pytest.approx(92.5)


def _run_with_encoder(run, monkeypatch, *, words, script, encode):
    # fixture `run` fixes encode=fake_encode;
    # wrap evaluate_session to swap the encoder for this test.
    orig = pipeline.evaluate_session

    def patched(audio, scr, baseline, *, vad_params, encode=None):  # noqa: ARG001
        return orig(audio, scr, baseline, vad_params=vad_params, encode=enc)

    enc = encode
    monkeypatch.setattr(pipeline, "evaluate_session", patched)
    return run(words=words, script=script)


def test_near_miss_at_pipeline_level(run):
    # "friends" vs "friend": CMU F R EH N D Z vs F R EH N D -> Lev = 1, max length 6 -> sim = 5/6
    # = 0.833 in [0.65, 0.90] -> near_miss. A does not deduct near-miss -> 100.
    # P_clarity = clamp(100 * (1 - 5 * 1/4)) = clamp(-25) = 0. P = 0.5*0 + 0.5*100 = 50.
    words = [w("My", 0.0, 0.4), w("friend", 0.5, 0.9), w("are", 1.0, 1.4), w("here.", 1.5, 2.0)]
    r = run(words=words, script="My friends are here.")
    assert r.accuracy_detail["n_near_miss"] == 1
    assert r.accuracy_detail["n_ref"] == 4
    assert r.components["accuracy"] == 100.0
    assert r.subscores["p_clarity"] == 0.0
    assert r.components["pronunciation"] == pytest.approx(50.0)
    # Overall = 0.4*100 + 0.3*(275/3) + 0.2*50 + 0.1*100 = 40 + 27.5 + 10 + 10 = 87.5
    assert r.overall == pytest.approx(87.5)


# ---- Step E1: contour_st, loudness_db, warnings (hand-computed, not measured) ----


def test_loudness_series_passed_through(run):
    custom = {"start_s": 0.0, "step_s": 0.1, "values": [70.0] * 22}
    assert run(loudness=custom).display_only["loudness_db"] == custom


def test_loudness_series_none_is_kept_none(run):
    r = run(loudness=None)
    assert r.status == "ok" and r.display_only["loudness_db"] is None


def test_contour_none_and_no_f0_flag_when_no_f0(run):
    r = run(f0=[])
    assert r.pitch_detail["contour_st"] is None
    assert "no_f0" in r.flags


def test_warnings_empty_in_default_fixture(run):
    # WPM 120 (warning thresholds 110/175), filler 0 %, R_st 8.4 >= 4 -> no warning
    assert run().warnings == []


def test_warning_wpm_slow(run):
    # 4 words, span 0.0 -> 2.2 = 2.2 s -> WPM = 4 / (2.2/60) = 109.09 < 110
    words = [
        w("Good", 0.0, 0.4),
        w("morning", 0.6, 1.0),
        w("my", 1.2, 1.6),
        w("friends.", 1.8, 2.2),
    ]
    r = run(words=words)
    assert r.fluency_detail["wpm"] == pytest.approx(109.0909, abs=1e-3)
    assert r.warnings == ["wpm_slow"]


def test_warning_wpm_fast(run):
    # span 1.0 s -> WPM = 4 / (1/60) = 240 > 175 (voiced 1.0/2.2 = 45 % >= 30 %)
    words = [
        w("Good", 0.0, 0.2),
        w("morning", 0.25, 0.5),
        w("my", 0.55, 0.75),
        w("friends.", 0.8, 1.0),
    ]
    r = run(words=words, segments=(SpeechSegment(0.0, 1.0),))
    assert r.fluency_detail["wpm"] == pytest.approx(240.0)
    assert r.warnings == ["wpm_fast"]


def test_warning_filler_high(run):
    # Same data as test_stt_filler_listed...: R = 1/4 = 25 % >= 4; WPM 120; R_st 8.4
    words = [
        w("Good", 0.0, 0.4),
        w("um", 0.45, 0.55),
        w("morning", 0.6, 1.0),
        w("my", 1.1, 1.5),
        w("friends.", 1.6, 2.0),
    ]
    assert run(words=words).warnings == ["filler_high"]


def test_warning_monotone(run):
    # Flat F0: every ST = 0 -> R_st = 0 < 4 -> monotone. WPM 120, no filler.
    flat = [(0.05, 100.0), (0.55, 100.0), (1.05, 100.0), (1.55, 100.0)]
    r = run(f0=flat)
    assert r.pitch_detail["range_semitones"] == pytest.approx(0.0)
    assert r.warnings == ["monotone"]


def test_warnings_order_slow_filler_monotone(run):
    # span 2.2 s, 4 real words = 109.09 WPM (slow) + 1 filler (25 %) + flat F0
    words = [
        w("Good", 0.0, 0.4),
        w("um", 0.45, 0.55),
        w("morning", 0.6, 1.0),
        w("my", 1.2, 1.6),
        w("friends.", 1.8, 2.2),
    ]
    flat = [(0.05, 100.0), (0.55, 100.0), (1.05, 100.0), (1.55, 100.0)]
    r = run(words=words, f0=flat)
    assert r.warnings == ["wpm_slow", "filler_high", "monotone"]


def test_insufficient_has_no_warnings_loudness_or_contour(run):
    r = run(segments=(SpeechSegment(0.0, 1.0),), duration=10.0)
    assert r.status == "insufficient_audio"
    assert r.warnings == []
    assert r.display_only["loudness_db"] is None
    assert r.pitch_detail.get("contour_st") is None


def test_empty_transcript_has_no_warnings_or_loudness(run):
    r = run(words=[])
    assert r.status == "insufficient_audio"
    assert r.warnings == [] and r.display_only["loudness_db"] is None


@pytest.mark.parametrize(
    "kwargs",
    [
        {},
        {"f0": []},
        {"loudness": None},
        {"segments": (SpeechSegment(0.0, 1.0),), "duration": 10.0},
    ],
)
def test_result_json_is_strict(run, kwargs):
    r = run(**kwargs)
    json.dumps(r.model_dump(mode="json"), allow_nan=False)


def test_empty_script_gives_null_scores(run):
    r = run(script="")
    assert r.components["accuracy"] is None
    assert r.subscores["p_clarity"] is None
    assert r.components["pronunciation"] is None
    assert r.components["semantic"] is None
    assert r.overall is None and r.label is None
    assert "empty_script" in r.flags


def test_evaluate_stage_callbacks_preserve_result(run):
    stages = []
    original = run().model_dump(mode="json")
    observed = run(on_stage=stages.append).model_dump(mode="json")
    assert stages == ["decode", "vad", "stt", "align", "fluency", "pitch", "semantic"]
    assert observed == original


def test_evaluate_cancels_between_stages(run):
    stages = []
    with pytest.raises(pipeline.EvaluationCancelled):
        run(on_stage=stages.append, should_cancel=lambda: "vad" in stages)
    assert stages == ["decode", "vad"]


def test_insufficient_stage_callbacks(run):
    stages = []
    run(segments=(SpeechSegment(0.0, 1.0),), duration=10.0, on_stage=stages.append)
    assert stages == ["decode", "vad"]
    stages.clear()
    run(words=[], on_stage=stages.append)
    assert stages == ["decode", "vad", "stt"]


@pytest.mark.parametrize(("accuracy", "semantic", "status"), [
    (19.999, 100, "insufficient_audio"),
    (20, 19.999, "insufficient_audio"),
    (20, 20, "ok"),
    (49.9, 0, "insufficient_audio"),
    (50, 0, "ok"),
    (None, 0, "insufficient_audio"),
    (20, None, "ok"),
])
def test_score_gate_uses_unrounded_values(run, monkeypatch, accuracy, semantic, status):
    original = pipeline.accuracy_scores

    def fake_accuracy(result):
        return replace(original(result), accuracy=accuracy)

    monkeypatch.setattr(pipeline, "accuracy_scores", fake_accuracy)
    monkeypatch.setattr(pipeline, "score_semantic", lambda _: semantic)
    stages = []
    result = run(stt_flags=("test_flag",), on_stage=stages.append)
    expected_stages = ["decode", "vad", "stt", "align"]
    if accuracy is None or accuracy >= 20:
        expected_stages += ["fluency", "pitch", "semantic"]
    assert stages == expected_stages
    assert result.status == status
    if status != "ok":
        assert result.reason == "off_script"
        assert result.stt == {"provider": "deepgram", "model": "nova-2"}
        assert "test_flag" in result.flags


def test_one_sentence_misheard_word_passes_semantic_gate(run, monkeypatch):
    monkeypatch.setattr(pipeline, "score_semantic", lambda _: 0)
    result = run(
        script="Hi guys I'm Bao",
        words=[w("Hi", 0.0, 0.4), w("guys", 0.5, 0.9),
               w("I'm", 1.0, 1.4), w("Bob", 1.5, 2.0)],
    )
    assert result.components["accuracy"] == pytest.approx(75)
    assert result.components["semantic"] == 0
    assert result.status == "ok"


@pytest.mark.parametrize(("accuracy", "semantic", "expected"), [
    (19.9, 0, "accuracy=19.9 semantic=None n_sentences=1 gate=accuracy"),
    (49.9, 0, "accuracy=49.9 semantic=0 n_sentences=1 gate=semantic"),
    (None, 0, "accuracy=nan semantic=0 n_sentences=1 gate=semantic"),
])
def test_off_script_gate_log(run, monkeypatch, caplog, accuracy, semantic, expected):
    original = pipeline.accuracy_scores
    monkeypatch.setattr(
        pipeline, "accuracy_scores", lambda result: replace(original(result), accuracy=accuracy)
    )
    monkeypatch.setattr(pipeline, "score_semantic", lambda _: semantic)
    with caplog.at_level(logging.WARNING, logger=pipeline.__name__):
        result = run()
    assert result.reason == "off_script"
    messages = [
        record.getMessage() for record in caplog.records if record.name == pipeline.__name__
    ]
    assert messages == ["off_script gate: " + expected]

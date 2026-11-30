# EvaluationResultV2 contract fixtures

**SYNTHETIC DATA, NOT MEASURED RESULTS.** No real audio, no measurements.

Source: the `run` fixture in `tests/audio_processing/test_pipeline_evaluate.py` with fake STT, VAD,
F0 and loudness. The files are `EvaluationResultV2.model_dump(mode="json")` (ADR-004).

| File | Case |
|---|---|
| `evaluation_ok.json` | Default ok case of `run` (script read correctly, no errors) |
| `evaluation_ok_mixed.json` | Ok case with `sub`, `del`, `ins`, `near_miss`, one STT filler, `hesitation` and `forgot_word` pauses, contour/loudness with both numbers and `null` |
| `evaluation_insufficient.json` | `insufficient_audio`, `reason = low_voiced_ratio` |

Regenerate (after changing the contract, then review the diff):

```
UPDATE_FIXTURES=1 uv run pytest -q tests/audio_processing/test_contract_fixture.py
```

The JS tests (`mapResult`, phase E4) read these files as input.

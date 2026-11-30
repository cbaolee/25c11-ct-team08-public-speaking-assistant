import json
from datetime import date, datetime
from pathlib import Path
from uuid import UUID

import pytest
from pydantic import ValidationError

from src.app.db.models import ScheduleEventRow
from src.app.routes.schedule import ScheduleEventPayload, _from_payload
from src.app.schedule import rules

CASES = json.loads(Path("tests/fixtures/schedule_cases.json").read_text())


def dt(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


@pytest.mark.parametrize("case", CASES, ids=lambda case: case["name"])
def test_cases(case):
    event = case["event"]
    payload = ScheduleEventPayload.model_validate(
        {k: v for k, v in event.items() if k not in {"id", "schedule_set_at", "details_edited_at"}}
    )
    now = dt(case["now"])
    assert (
        rules.validate_event(payload.model_dump(mode="python"), now) == case["expect"]["validate"]
    )
    try:
        stored = _from_payload(payload, dt(event["schedule_set_at"]))
    except ValidationError:
        # The DB model refuses an invalid event, so only validate_event can be compared.
        assert case["expect"]["validate"]
        return
    row = ScheduleEventRow(
        **stored.model_dump(),
        id=UUID(event["id"]),
        user_id=UUID(event["id"]),
        created_at=dt(event["schedule_set_at"]),
        updated_at=dt(event["schedule_set_at"]),
    )
    row.details_edited_at = dt(event["details_edited_at"]) if event["details_edited_at"] else None
    occurrences = rules.expand_occurrences(
        [row], date.fromisoformat(case["range"]["from"]), date.fromisoformat(case["range"]["to"])
    )
    assert len(occurrences) == len(case["expect"]["occurrences"])
    for occ, expected in zip(occurrences, case["expect"]["occurrences"], strict=True):
        assert occ["day"].isoformat() == expected["day"]
        assert occ["start"] == dt(expected["start"])
        assert rules.window_closes_at(occ) == dt(expected["window_closes_at"])
        assert rules.reminder_at(occ) == dt(expected["reminder_at"])
        assert rules.can_edit_schedule(occ, now) == expected["can_edit_schedule"]
        assert rules.can_edit_details(occ, now) == expected["can_edit_details"]
        checkin = case.get("checkins", {}).get(expected["day"])
        if checkin:
            checkin = {key: dt(value) if value else None for key, value in checkin.items()}
        assert rules.occurrence_status(occ, checkin, now) == expected["status"]
        assert rules.reminder_state(occ, row, now) == expected["reminder_state"]
    until = rules.series_until(row)
    assert (until.isoformat() if until else None) == case["expect"]["series_until"]
    if "remaining_count" in case["expect"]:
        remaining = case["expect"]["remaining_count"]
        assert (
            rules.remaining_count(row, date.fromisoformat(remaining["day"])) == remaining["value"]
        )


def test_validation_ai_requires_length():
    data = {**CASES[0]["event"], "script": {"kind": "ai"}, "duration_min": None}
    payload = ScheduleEventPayload.model_validate(
        {k: v for k, v in data.items() if k not in {"id", "schedule_set_at", "details_edited_at"}}
    )
    assert rules.validate_event(payload.model_dump(mode="python"), dt(CASES[0]["now"])) == {
        "duration_min": "ai_needs_length"
    }


def test_invalid_fields_use_web_error_codes():
    payload = ScheduleEventPayload.model_validate(
        {
            k: v
            for k, v in CASES[0]["event"].items()
            if k not in {"id", "schedule_set_at", "details_edited_at"}
        }
    ).model_dump(mode="python")
    now = dt(CASES[0]["now"])
    for recurrence, expected in [
        (None, {"recurrence": "invalid"}),
        ({"kind": "custom", "days": [0], "end": {"kind": "never"}}, {"days": "empty"}),
        ({"kind": "daily", "end": {"kind": "until"}}, {"until": "before_start"}),
    ]:
        assert rules.validate_event({**payload, "recurrence": recurrence}, now) == expected
    assert rules.validate_event({**payload, "note": None}, now) == {"note": "too_long"}

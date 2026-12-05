"""Weekly Report plan for the coming week (plan.py)."""

from datetime import UTC, date, datetime, time
from uuid import uuid4

from src.app.db.models import NewScheduleEvent, ScheduleEventRow, SessionStatsRow
from src.app.weekly import plan

TZ = "Asia/Ho_Chi_Minh"
MONDAY = date(2026, 11, 23)


def _session(day: int, hour_local: int, minutes: float = 10) -> SessionStatsRow:
    # Ho Chi Minh City is UTC+7
    at = datetime(2026, 11, 23 + day - 1, hour_local - 7, 15, tzinfo=UTC)
    return SessionStatsRow(id=uuid4(), created_at=at, audio_duration_s=minutes * 60)


def _event(day: date) -> ScheduleEventRow:
    data = NewScheduleEvent(
        start_date=day,
        all_day=True,
        timezone=TZ,
        category="any",
        color="lime",
        script_kind="free",
        repeat_kind="none",
        end_kind="never",
    )
    now = datetime(2026, 11, 20, tzinfo=UTC)
    return ScheduleEventRow(
        **data.model_dump() | {"schedule_set_at": now},
        id=uuid4(),
        user_id=uuid4(),
        created_at=now,
        updated_at=now,
    )


def test_session_count_is_last_week_plus_one_in_range():
    assert plan.session_count(0) == 2
    assert plan.session_count(2) == 3
    assert plan.session_count(9) == 5


def test_plan_follows_the_usual_days_and_hour():
    # Tuesday and Thursday evenings, once on Saturday morning
    sessions = [_session(2, 20), _session(4, 20), _session(2, 20, 20), _session(6, 9)]
    result = plan.suggest_plan(sessions, [], MONDAY, TZ, 3, None)
    assert result["week_start"] == "2026-11-30" and result["sessions"] == 4
    assert [i["date"] for i in result["items"]] == [
        "2026-11-30",  # Monday: filler day, far from the others
        "2026-12-01",  # Tuesday
        "2026-12-03",  # Thursday
        "2026-12-05",  # Saturday
    ]
    assert {i["time"] for i in result["items"]} == {"20:00"}
    assert {i["duration_min"] for i in result["items"]} == {10}
    assert result["items"][0]["category"] == "any"


def test_plan_skips_days_with_an_event_and_uses_short_sessions_for_fluency():
    sessions = [_session(2, 7), _session(3, 7)]
    events = [_event(date(2026, 12, 1))]  # next Tuesday is already planned
    result = plan.suggest_plan(
        sessions, events, MONDAY, TZ, 2, {"component": "fluency", "score": 60}
    )
    days = [i["date"] for i in result["items"]]
    # Wednesday is the usual day left; Monday and Friday keep a day between sessions
    assert days == ["2026-11-30", "2026-12-02", "2026-12-04"]
    assert {i["time"] for i in result["items"]} == {"07:00"}
    assert {i["duration_min"] for i in result["items"]} == {5}
    assert result["busy_days"] == 1


def test_no_habit_uses_the_default_hour():
    result = plan.suggest_plan([], [], MONDAY, TZ, 0, None)
    assert len(result["items"]) == 2
    assert result["items"][0]["time"] == "19:00"
    assert result["items"][0]["duration_min"] == 10


def test_plan_items_are_valid_practice_events():
    result = plan.suggest_plan([_session(1, 8)], [], MONDAY, TZ, 1, None)
    for item in result["items"]:
        NewScheduleEvent(
            start_date=date.fromisoformat(item["date"]),
            all_day=False,
            start_time=time.fromisoformat(item["time"]),
            timezone=TZ,
            duration_min=item["duration_min"],
            category=item["category"],
            color="lime",
            script_kind="free",
            note=item["note"],
            repeat_kind="none",
            end_kind="never",
        )

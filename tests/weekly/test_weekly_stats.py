"""Weekly Report numbers: which sessions are used and what is computed (stats.py)."""

from datetime import UTC, date, datetime, time, timedelta
from uuid import uuid4

from src.app.db.factory import build_memory_repos
from src.app.db.models import NewScheduleEvent, NewSession, SessionStatsRow
from src.app.weekly import stats

TZ = "Asia/Ho_Chi_Minh"
MONDAY = date(2026, 11, 23)
START, END = stats.week_bounds(MONDAY, TZ)


def _session(at: datetime, overall: float = 80, wpm: float = 140, **parts) -> SessionStatsRow:
    components = {"accuracy": 80, "fluency": 80, "pronunciation": 80, "semantic": 80} | parts
    return SessionStatsRow(
        id=uuid4(),
        created_at=at,
        topic="Wildlife",
        overall=overall,
        components=components,
        audio_duration_s=120,
        result={
            "fluency_detail": {"wpm": wpm},
            "alignment": [
                {"status": "sub", "ref_word": "Habitat,"},
                {"status": "equal", "ref_word": "the"},
                {"status": "del", "ref_word": "species"},
            ],
        },
    )


def _newest_first(rows):
    return sorted(rows, key=lambda s: s.created_at, reverse=True)


def test_week_bounds_use_local_midnight():
    assert START == datetime(2026, 11, 22, 17, 0, tzinfo=UTC)
    assert END - START == timedelta(days=7)


def test_enough_sessions_last_week_uses_only_that_week():
    old = _session(START - timedelta(days=3))
    week = [_session(START + timedelta(days=d, hours=2)) for d in (0, 2, 4)]
    basis, picked = stats.pick_sessions(_newest_first([old, *week]), START)
    assert basis == "last_week"
    assert [s.id for s in picked] == [s.id for s in week]  # oldest first


def test_few_sessions_last_week_uses_the_recent_ones():
    older = [_session(START - timedelta(days=d)) for d in range(1, 10)]
    week = [_session(START + timedelta(hours=5))]
    basis, picked = stats.pick_sessions(_newest_first([*older, *week]), START)
    assert basis == "recent_sessions"
    assert len(picked) == 7
    assert picked[-1].id == week[0].id


def test_no_session_means_no_report():
    assert stats.pick_sessions([], START) == ("none", [])


def test_missed_words_read_full_and_compact_sessions():
    full = _session(START)
    compact = SessionStatsRow(
        id=uuid4(),
        created_at=START,
        is_compact=True,
        mistakes=[
            {"type": "alignment", "status": "near_miss", "ref_word": "Species."},
            {"type": "filler", "text": "um"},
            {"type": "alignment", "status": "ins", "ref_word": None},
        ],
    )
    assert stats.missed_words(full) == ["habitat", "species"]
    assert stats.missed_words(compact) == ["species"]
    assert stats.top_mistake_words([full, compact], 5) == [
        {"word": "species", "count": 2},
        {"word": "habitat", "count": 1},
    ]


def test_compute_stats_with_a_previous_report():
    sessions = [
        _session(START + timedelta(days=1), overall=70, wpm=170, fluency=60, accuracy=90),
        _session(START + timedelta(days=3), overall=80, wpm=180, fluency=70, accuracy=90),
    ]
    previous = {"scores": {"overall": 70, "accuracy": 85, "fluency": 65}}
    result = stats.compute_stats(
        "last_week", sessions, MONDAY, TZ, previous, {"done": 1, "missed": 2}, 2
    )
    assert result["sessions"] == 2 and result["minutes"] == 4.0
    assert result["period_end"] == "2026-11-29"
    assert result["first_day"] == "2026-11-24" and result["last_day"] == "2026-11-26"
    assert result["scores"]["overall"] == 75.0 and result["scores"]["fluency"] == 65.0
    assert result["change"]["overall"] == 5.0
    assert result["change"]["pronunciation"] is None  # nothing to compare with
    assert result["best"] == {
        "component": "accuracy",
        "reason": "improved",
        "score": 90.0,
        "change": 5.0,
    }
    assert result["weakest"] == {"component": "fluency", "score": 65.0}
    assert result["wpm"]["state"] == "fast"
    assert result["topics"] == [{"topic": "Wildlife", "count": 2}]
    assert [o["id"] for o in result["practice_next"]] == [
        "missed_words",
        "slow_down",
        "practice_fluency",
    ]
    assert [o["action"] for o in result["practice_next"]] == [
        "open_latest_report",
        "open_practice",
        "open_practice",
    ]


def test_good_scores_have_no_weak_part_and_keep_going():
    session = _session(START, overall=95, accuracy=95, fluency=95, pronunciation=95, semantic=95)
    session.result["alignment"] = []
    result = stats.compute_stats(
        "last_week", [session], MONDAY, TZ, None, {"done": 0, "missed": 0}, 1
    )
    assert result["best"]["reason"] == "highest"
    assert result["weakest"] is None
    assert result["change"]["overall"] is None
    assert result["practice_next"] == [{"id": "keep_going", "action": "open_practice"}]


def test_schedule_counts_done_and_missed():
    repos = build_memory_repos()
    user = uuid4()
    event = repos.schedule.create_event(
        user,
        NewScheduleEvent(
            start_date=MONDAY,
            all_day=False,
            start_time=time(19, 0),
            timezone=TZ,
            category="any",
            color="lime",
            script_kind="free",
            repeat_kind="daily",
            end_kind="count",
            end_count=3,
        ),
    )
    checkin_at = datetime(2026, 11, 23, 12, 5, tzinfo=UTC)  # 19:05 local on Monday
    checkins = {
        f"{event.id}@2026-11-23": {"checkin_at": checkin_at, "done_at": checkin_at},
    }
    now = datetime(2026, 11, 30, 1, 0, tzinfo=UTC)
    counts = stats.schedule_counts([event], checkins, MONDAY, MONDAY + timedelta(days=6), now)
    assert counts == {"done": 1, "missed": 2}


def test_memory_repo_lists_scored_sessions_before_a_time():
    repos = build_memory_repos()
    user = uuid4()
    for status in ("ok", "insufficient_audio"):
        repos.sessions.create_session(
            user,
            NewSession(
                id=uuid4(),
                script_snapshot="Hello",
                status=status,
                result={"fluency_detail": {"wpm": 120}},
                result_schema_version="1",
                overall=80 if status == "ok" else None,
            ),
        )
    now = datetime.now(UTC) + timedelta(seconds=1)
    rows = repos.sessions.list_scored_before(user, now, 10)
    assert len(rows) == 1 and rows[0].overall == 80
    assert repos.sessions.list_scored_before(user, now - timedelta(days=1), 10) == []

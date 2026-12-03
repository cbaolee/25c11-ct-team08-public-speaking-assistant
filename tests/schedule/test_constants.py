import re
from pathlib import Path

from src.app.constants import CONSTANTS
from src.app.schedule import rules


def test_schedule_constants_match_web():
    source = Path("src/web/static/js/schedule/schedule_model.js").read_text(encoding="utf-8")
    for name in (
        "CHECKIN_WINDOW_H",
        "REMINDER_LEAD_MIN",
        "ALL_DAY_REMINDER_HOUR",
        "NOTE_MAX_CHARS",
        "COUNT_MAX",
    ):
        match = re.search(rf"\b{name}\s*=\s*(\d+)", source)
        assert match is not None
        assert int(match.group(1)) == getattr(rules, name) == CONSTANTS["schedule"][name.lower()]

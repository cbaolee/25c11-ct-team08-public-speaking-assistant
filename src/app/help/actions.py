"""Navigation ids the Help Assistant may answer with (Nav Chips).

The LLM never sends a URL: it may only name one of these ids, and the browser turns the id into
a screen change (HELP_ACTIONS in src/web/static/js/help_actions.js has the same ids). A new
screen or popup the chat should open needs an id here, an entry there, and a Help KB entry.
"""

GUIDE_SECTIONS = ("home", "script", "practice", "schedule", "profile", "evaluate", "feedback")
SETTINGS_PANES = ("permissions", "audio", "speed", "password", "delete")

ALLOWED_ACTIONS: frozenset[str] = frozenset(
    {
        "open_home",
        "open_history",
        "open_latest_report",
        "open_weekly_report",
        "open_history_charts",
        "open_script_studio",
        "open_practice",
        "open_schedule",
        "new_practice_event",
        "open_profile",
        "open_settings",
        "open_feedback",
        *(f"open_guide:{section}" for section in GUIDE_SECTIONS),
        *(f"open_settings:{pane}" for pane in SETTINGS_PANES),
    }
)


def keep_allowed(actions: object, limit: int) -> list[str]:
    """The allowed ids of `actions` in their order, without repeats, at most `limit`."""
    if not isinstance(actions, list):
        return []
    kept: list[str] = []
    for action in actions:
        if isinstance(action, str) and action in ALLOWED_ACTIONS and action not in kept:
            kept.append(action)
    return kept[:limit]

"""Check the LLM reply before it is shown."""

import json
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Literal

from src.app.help.actions import keep_allowed
from src.app.help.kb import Match

MAX_ACTIONS = 2


@dataclass(frozen=True)
class CheckedReply:
    kind: Literal["answer", "fallback", "out_of_scope"]
    reply: str = ""
    actions: list[str] = field(default_factory=list)
    reason: str = ""


def check_reply(raw: str, matches: Sequence[Match]) -> CheckedReply:
    """The reply to show, or why the Out Of Scope Reply or the Fallback Answer is used instead."""
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return CheckedReply("out_of_scope", reason="not_json")
    if not isinstance(data, dict) or data.get("out_of_scope") is not False:
        return CheckedReply("out_of_scope", reason="out_of_scope")
    reply = data.get("reply")
    if not isinstance(reply, str) or not reply.strip():
        return CheckedReply("out_of_scope", reason="empty")
    return CheckedReply("answer", reply.strip(), keep_allowed(data.get("actions"), MAX_ACTIONS))

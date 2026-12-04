"""Check the LLM reply before it is shown (step 5 of the Help Assistant, ADR-024).

The prompt asks the LLM to stay on topic, but a user can still type anything into it, so the
reply itself is checked by code:

| Reply                                                        | Shown instead            |
| ------------------------------------------------------------ | ------------------------ |
| not a JSON object, `out_of_scope` not false                  | Out Of Scope Reply       |
| a banned word ([help] banned_words) or a web address         | Out Of Scope Reply       |
| empty, longer than reply_max_chars, an i18n key the Help KB  | Fallback Answer (the     |
| does not use, or a broken {{...}} marker                     | best entry's own answer) |

`actions` keeps only ids of ALLOWED_ACTIONS (unknown ids are dropped, the reply stays).
"""

import json
import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Literal

from src.app.constants import CONSTANTS
from src.app.help.actions import keep_allowed
from src.app.help.kb import I18N_KEY

MAX_ACTIONS = 2
_WEB_ADDRESS = re.compile(r"://|\bwww\.|\b[a-z0-9-]+\.(?:com|net|org|io|ai|dev|app|co|vn)\b", re.I)


@dataclass(frozen=True)
class CheckedReply:
    kind: Literal["answer", "fallback", "out_of_scope"]
    reply: str = ""
    actions: list[str] = field(default_factory=list)
    reason: str = ""


def _banned_pattern(words: Iterable[str]) -> re.Pattern[str] | None:
    words = [w.strip() for w in words if w.strip()]
    if not words:
        return None
    parts = sorted((r"\s+".join(map(re.escape, w.split())) for w in words), key=len, reverse=True)
    return re.compile(r"(?<![A-Za-z0-9])(?:" + "|".join(parts) + r")(?![A-Za-z0-9])", re.I)


def banned_word(text: str, words: Iterable[str] | None = None) -> str | None:
    """The first banned word in `text` (i18n markers are not read), or None."""
    pattern = _banned_pattern(CONSTANTS["help"]["banned_words"] if words is None else words)
    if pattern is None:
        return None
    match = pattern.search(I18N_KEY.sub(" ", text))
    return match.group(0) if match else None


def check_reply(raw: str, known_keys: Iterable[str]) -> CheckedReply:
    """The reply to show, or why the Out Of Scope Reply or the Fallback Answer is used instead.

    `known_keys` are the i18n keys the Help KB uses; the LLM may only copy those.
    """
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return CheckedReply("out_of_scope", reason="not_json")
    if not isinstance(data, dict):
        return CheckedReply("out_of_scope", reason="not_object")
    if data.get("out_of_scope") is not False:
        return CheckedReply("out_of_scope", reason="out_of_scope")
    reply = data.get("reply")
    if not isinstance(reply, str) or not reply.strip():
        return CheckedReply("fallback", reason="empty")
    reply = reply.strip()
    word = banned_word(reply)
    if word:
        return CheckedReply("out_of_scope", reason=f"banned_word:{word.lower()}")
    if _WEB_ADDRESS.search(I18N_KEY.sub(" ", reply)):
        return CheckedReply("out_of_scope", reason="web_address")
    if len(reply) > CONSTANTS["help"]["reply_max_chars"]:
        return CheckedReply("fallback", reason="too_long")
    unknown = set(I18N_KEY.findall(reply)) - set(known_keys)
    if unknown:
        return CheckedReply("fallback", reason="unknown_key:" + ",".join(sorted(unknown)))
    if "{{" in I18N_KEY.sub("", reply) or "}}" in I18N_KEY.sub("", reply):
        return CheckedReply("fallback", reason="broken_marker")
    return CheckedReply("answer", reply, keep_allowed(data.get("actions"), MAX_ACTIONS))

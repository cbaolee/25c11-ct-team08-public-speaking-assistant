"""Layer 1 findings: which sentences of a script the blocklist blocks, with code point offsets.

Used when saving or editing a script and in the Script Studio chat, to underline the blocked
sentences (ADR-018 D7). The check on Use this script was removed (ADR-026).
"""

import re
from dataclasses import asdict, dataclass

from src.text_processing.moderation import ContentModerator


@dataclass(frozen=True)
class Span:
    """A span whose offsets are Python code points in the original text."""

    start: int
    end: int


@dataclass(frozen=True)
class Finding:
    """A finding with offsets in Python code points in the original text."""

    kind: str
    start: int
    end: int
    text: str
    scope: str
    category: str | None = None
    label: str | None = None
    message: str = ""
    suggestions: tuple[str, ...] = ()


def _trim(text: str, start: int, end: int) -> Span:
    while start < end and text[start].isspace():
        start += 1
    while end > start and text[end - 1].isspace():
        end -= 1
    return Span(start, end)


def split_paragraphs(text: str) -> list[Span]:
    """Split text into paragraphs with original-text Python code point offsets."""
    spans = []
    start = 0
    for match in re.finditer(r"\n\s*\n", text):
        spans.append(_trim(text, start, match.start()))
        start = match.end()
    spans.append(_trim(text, start, len(text)))
    return [span for span in spans if span.start < span.end]


def split_sentences(text: str, para: Span) -> list[Span]:
    """Split a paragraph into sentences with original-text Python code point offsets."""
    spans = []
    start = para.start
    for match in re.finditer(
        r"""[.!?]+["'”’\)\]\}]* (?=\s|$)""".replace(" ", ""), text[para.start : para.end]
    ):
        end = para.start + match.end()
        spans.append(_trim(text, start, end))
        start = end
    spans.append(_trim(text, start, para.end))
    return [span for span in spans if span.start < span.end]


def layer1_findings(text: str, layer1: ContentModerator, sentences=None) -> list[Finding]:
    """Layer 1 (blocklist) findings per sentence, code point offsets in `text`.

    Also used by the save-script routes to show where a rejected script was blocked.
    """
    if sentences is None:
        sentences = [s for p in split_paragraphs(text) for s in split_sentences(text, p)]
    return [
        Finding(
            "unsafe",
            s.start,
            s.end,
            text[s.start : s.end],
            "sentence",
            "blocklist",
            "Offensive or manipulative wording",
            "This sentence contains words that are not allowed.",
        )
        for s in sentences
        if not layer1.check_text(text[s.start : s.end], use_layer2=False).allowed
    ]


def finding_dict(finding: Finding) -> dict:
    data = asdict(finding)
    data["suggestions"] = list(data["suggestions"])
    return data

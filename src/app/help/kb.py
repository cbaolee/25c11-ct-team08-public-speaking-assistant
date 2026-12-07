"""Help KB: the ready answers in docs/help_kb/*.md and the search over them.

Each file is one entry: a frontmatter block, then the answer (also the Fallback Answer).

    ---
    id: make_script
    questions:
      - How do I make a script?
    actions: [open_script_studio]
    screens: [Script Studio]
    context: [latest_sessions]      (optional; also weekly_report)
    ---
    Open {{t:nav.script}} in the top bar ...

Button names in the answer are i18n keys ({{t:group.key}}); the browser replaces them with the
text of src/web/static/js/i18n.js. The questions of every entry are embedded with MiniLM once,
when the index is first built (server start-up warms it), and kept in memory.
"""

import logging
import re
import threading
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from src.app.constants import CONSTANTS, REPO_ROOT

logger = logging.getLogger(__name__)

KB_DIR = REPO_ROOT / "docs" / "help_kb"
I18N_KEY = re.compile(r"\{\{t:([A-Za-z0-9_.]+)\}\}")
CONTEXT_KINDS = frozenset({"latest_sessions", "weekly_report"})
_ID = re.compile(r"^[a-z0-9_]{1,60}$")
_WORD = re.compile(r"[a-z0-9]+")
# Words left out of the lexical fallback score: they match almost every question
_STOP_WORDS = frozenset(
    "a an and are be can do does for how i in is it me my of on or the this to what when "
    "where which why with you your".split()
)

Encoder = Callable[[list[str]], np.ndarray]


class HelpKbError(ValueError):
    """A Help KB file does not follow the format above."""


@dataclass(frozen=True)
class HelpEntry:
    id: str
    questions: tuple[str, ...]
    actions: tuple[str, ...]
    screens: tuple[str, ...]
    context: tuple[str, ...]
    body: str

    @property
    def i18n_keys(self) -> set[str]:
        return set(I18N_KEY.findall(self.body))


def _parse_list(value: str, path: Path, key: str) -> list[str]:
    value = value.strip()
    if not (value.startswith("[") and value.endswith("]")):
        raise HelpKbError(f"{path.name}: {key} must be a [list]")
    return [item.strip() for item in value[1:-1].split(",") if item.strip()]


def parse_entry(text: str, path: Path) -> HelpEntry:
    """One entry from the text of one file; HelpKbError when the format is wrong."""
    lines = text.replace("\r\n", "\n").split("\n")
    if not lines or lines[0].strip() != "---":
        raise HelpKbError(f"{path.name}: line 1 must be '---'")
    try:
        end = next(i for i in range(1, len(lines)) if lines[i].strip() == "---")
    except StopIteration as err:
        raise HelpKbError(f"{path.name}: the frontmatter has no closing '---'") from err
    fields: dict[str, object] = {}
    current: list[str] | None = None
    for line in lines[1:end]:
        if not line.strip():
            continue
        if line.startswith("  - ") and current is not None:
            current.append(line[4:].strip())
            continue
        key, sep, value = line.partition(":")
        if not sep or line.startswith(" "):
            raise HelpKbError(f"{path.name}: cannot read the line {line!r}")
        key = key.strip()
        if key in fields:
            raise HelpKbError(f"{path.name}: {key} is set twice")
        if key == "questions" and not value.strip():
            current = []
            fields[key] = current
        elif key == "id":
            fields[key] = value.strip()
            current = None
        elif key in ("actions", "screens", "context"):
            fields[key] = _parse_list(value, path, key)
            current = None
        else:
            raise HelpKbError(f"{path.name}: unknown key {key!r}")
    body = "\n".join(lines[end + 1 :]).strip()
    entry_id = fields.get("id")
    questions = fields.get("questions") or []
    if not isinstance(entry_id, str) or not _ID.match(entry_id):
        raise HelpKbError(f"{path.name}: id must be lower_snake_case")
    if entry_id != path.stem:
        raise HelpKbError(f"{path.name}: id must equal the file name ({path.stem})")
    if not questions:
        raise HelpKbError(f"{path.name}: needs at least one question")
    if not body:
        raise HelpKbError(f"{path.name}: the answer is empty")
    context = tuple(fields.get("context") or [])
    unknown = set(context) - CONTEXT_KINDS
    if unknown:
        raise HelpKbError(f"{path.name}: unknown context {sorted(unknown)}")
    return HelpEntry(
        id=entry_id,
        questions=tuple(questions),
        actions=tuple(fields.get("actions") or []),
        screens=tuple(fields.get("screens") or []),
        context=context,
        body=body,
    )


def load_kb(folder: Path = KB_DIR) -> list[HelpEntry]:
    """Every entry of the folder, sorted by file name."""
    entries = [parse_entry(p.read_text(encoding="utf-8"), p) for p in sorted(folder.glob("*.md"))]
    if not entries:
        raise HelpKbError(f"no Help KB entries in {folder}")
    return entries


def plain_text(body: str) -> str:
    """The answer without i18n markers, for embedding: {{t:nav.practice}} -> 'practice'."""
    return I18N_KEY.sub(lambda m: m.group(1).rsplit(".", 1)[-1], body)


def _words(text: str) -> set[str]:
    return {w for w in _WORD.findall(text.lower()) if w not in _STOP_WORDS}


@dataclass(frozen=True)
class Match:
    entry: HelpEntry
    score: float


class HelpIndex:
    """Cosine search of a message against the questions of every entry.

    An entry's score is its best question (or its answer text, which also covers wording the
    questions do not). Without an encoder (MiniLM not installed or not loadable) a word-overlap
    score is used instead, so the chat still works, less precisely.
    """

    def __init__(self, entries: Sequence[HelpEntry], encoder: Encoder | None) -> None:
        self.entries = list(entries)
        self._encoder = encoder
        self._owner: list[int] = []
        texts: list[str] = []
        for i, entry in enumerate(self.entries):
            for text in (*entry.questions, plain_text(entry.body)[:400]):
                texts.append(text)
                self._owner.append(i)
        self._texts = texts
        self._matrix = None if encoder is None else np.asarray(encoder(texts), dtype=np.float32)

    @property
    def semantic(self) -> bool:
        return self._matrix is not None

    def _scores(self, query: str) -> np.ndarray:
        if self._matrix is not None and self._encoder is not None:
            vector = np.asarray(self._encoder([query]), dtype=np.float32)[0]
            return self._matrix @ vector
        query_words = _words(query)
        if not query_words:
            return np.zeros(len(self._texts), dtype=np.float32)
        return np.array(
            [len(query_words & _words(t)) / len(query_words) for t in self._texts],
            dtype=np.float32,
        )

    def search(self, query: str, top_k: int) -> list[Match]:
        """The best `top_k` entries for `query`, best first (one score per entry)."""
        scores = self._scores(query)
        best = np.full(len(self.entries), -1.0, dtype=np.float32)
        for row, owner in enumerate(self._owner):
            best[owner] = max(best[owner], scores[row])
        order = np.argsort(-best, kind="stable")[:top_k]
        return [Match(self.entries[i], float(best[i])) for i in order]


def minilm_encoder() -> Encoder | None:
    """MiniLM, shared with the script pipeline (one model per process); None when unavailable."""
    from src.text_processing.retrieval import SemanticRetriever

    model = SemanticRetriever.get_model()
    if model is None:
        return None
    return lambda texts: SemanticRetriever._encode(model, texts)


_index: HelpIndex | None = None
_index_lock = threading.Lock()


def get_help_index() -> HelpIndex:
    """The index of docs/help_kb, built once per process (a few seconds the first time)."""
    global _index
    if _index is None:
        with _index_lock:
            if _index is None:
                encoder = minilm_encoder()
                if encoder is None:
                    logger.warning("Help KB: MiniLM unavailable, using word overlap search")
                _index = HelpIndex(load_kb(), encoder)
                logger.info("Help KB loaded: %d entries", len(_index.entries))
    return _index


def warm_help_index() -> None:
    """Build the index at start-up so the first message does not wait; errors are only logged."""
    try:
        get_help_index()
    except Exception:
        logger.exception("Help KB could not be loaded")


def min_score() -> float:
    return float(CONSTANTS["help"]["min_score"])

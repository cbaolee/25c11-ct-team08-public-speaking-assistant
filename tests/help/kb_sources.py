"""Read the names the Help KB must match: the naming glossary and the keys of i18n.js."""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GLOSSARY = ROOT / "docs" / "conventions" / "naming_glossary.md"
I18N_JS = ROOT / "src" / "web" / "static" / "js" / "i18n.js"
_BOLD = re.compile(r"\*\*([^*]+)\*\*")
_ROW_NAME = re.compile(r"^\|\s*\*\*([^*]+)\*\*\s*\|")


def glossary_names() -> set[str]:
    """Every bold name in the glossary (screens, popups and their parts)."""
    return set(_BOLD.findall(GLOSSARY.read_text(encoding="utf-8")))


def glossary_screens() -> set[str]:
    """The first column of the tables in sections 1 (main screens) and 2 (popups and overlays)."""
    names: set[str] = set()
    section = None
    for line in GLOSSARY.read_text(encoding="utf-8").splitlines():
        if line.startswith("## "):
            section = line[3:].split(".")[0].strip()
            continue
        match = _ROW_NAME.match(line)
        if match and section in ("1", "2"):
            names.add(match.group(1).strip())
    return names


def _skip_string(src: str, i: int) -> int:
    quote = src[i]
    i += 1
    while src[i] != quote:
        i += 2 if src[i] == "\\" else 1
    return i + 1


def _skip_literal(src: str, i: int) -> int | None:
    """Index after the string or comment that starts at i; None when none starts there."""
    if src[i] in "'\"`":
        return _skip_string(src, i)
    if src.startswith("//", i):
        end = src.find("\n", i)
        return len(src) if end < 0 else end
    if src.startswith("/*", i):
        return src.index("*/", i) + 2
    return None


def _block_end(src: str, start: int) -> int:
    """Index just after the `}` that closes the `{` at `start`, skipping strings."""
    depth, i = 0, start
    while True:
        ch = src[i]
        after = _skip_literal(src, i)
        if after is not None:
            i = after
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1


def _top_level_keys(src: str, start: int, end: int, *, objects: bool = False) -> dict[str, int]:
    """Keys directly inside the object literal src[start:end], with where their value starts.

    Text values by default; with objects=True, nested object values ({...}) instead.
    """
    keys: dict[str, int] = {}
    depth, i = 0, start
    value = r"\{" if objects else r"['\"`]"
    gap = r"(?:\s+|/\*[\s\S]*?\*/|//[^\n]*)*"  # spaces and comments before a key
    key = re.compile(r"[{,]" + gap + r"(?:'([^']+)'|([A-Za-z_$][\w$]*))\s*:\s*(" + value + ")")
    while i < end:
        ch = src[i]
        after = _skip_literal(src, i)
        if after is not None:
            i = after  # a quoted key was already read at the `{` or `,` before it
            continue
        if ch in "{,":
            if ch == "{":
                depth += 1
            match = key.match(src, i)
            if match and depth == 1:
                keys[match.group(1) or match.group(2)] = match.start(3)
        elif ch == "}":
            depth -= 1
        i += 1
    return keys


def _object_at(src: str, path: list[str]) -> tuple[int, int] | None:
    """(start, end) of the object TEXT.<path>: written inside TEXT or as TEXT.<path> = {...}."""
    for cut in range(len(path), -1, -1):
        head = "TEXT" + "".join("." + p for p in path[:cut])
        pattern = r"export const TEXT = \{" if cut == 0 else re.escape(head) + r" = \{"
        match = re.search(pattern, src)
        if not match:
            continue
        start = src.index("{", match.start())
        end = _block_end(src, start)
        for name in path[cut:]:
            child = _top_level_keys(src, start, end, objects=True).get(name)
            if child is None:
                break
            start, end = child, _block_end(src, child)
        else:
            return start, end
    return None


def i18n_has(key: str) -> bool:
    """Whether i18n.js has the text `key` (a.b or a.b.c ...), as T() in i18n.js reads it."""
    src = I18N_JS.read_text(encoding="utf-8")
    parts = key.split(".")
    if len(parts) < 2 or not all(parts):
        return False
    block = _object_at(src, parts[:-1])
    return block is not None and parts[-1] in _top_level_keys(src, *block)

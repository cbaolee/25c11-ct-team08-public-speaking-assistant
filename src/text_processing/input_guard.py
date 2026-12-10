"""Guard against junk chat input such as "aaaaa", "asdfgh" or "?????" (contract E v2).

The web client is expected to implement the same rules (not there yet);
`tests/fixtures/gibberish_vectors.json` is meant to keep both sides in step. The numbers below
are part of the rules, not settings to tune.
"""

import re
import unicodedata
from collections import Counter
from collections.abc import Iterable

GIBBERISH_MESSAGE = (
    "Your message looks like random or repeated characters. "
    "Please enter a clear **topic**, **details**, or **instructions**."
)
EDIT_FEEDBACK_INVALID_MESSAGE = (
    "Please describe what you would like to change in the script "
    "(for example: **make it shorter**, **add an example**, or **use a warmer tone**)."
)
MEANINGLESS_FILE_MESSAGE = (
    "The uploaded file does not contain meaningful readable text. "
    "Please upload a document with clear **notes** or **content**."
)

# High-precision HTML/XSS/SQLi attack payload detector (Item 13B): catches noisy code-injection
# payloads even when mixed with ordinary words like "Hello!" or attached alongside a file.
_CODE_INJECTION_PAYLOAD_RE = re.compile(
    r"<\s*script\b|</\s*script\s*>|<\s*(?:img|svg|iframe|object|embed|body)\b[^>]*\bon\w+\s*="
    r"|\bon(?:error|load|click|mouseover)\s*=\s*['\"]"
    r"|javascript\s*:"
    r"|['\";]\s*(?:drop|delete|truncate|alter)\s+(?:table|database|users)\b"
    r"|\bdrop\s+table\s+\w+\s*;"
    r"|\bunion\s+(?:all\s+)?select\b",
    re.IGNORECASE,
)
_HTML_TAG_RE = re.compile(r"</?\s*[a-z][a-z0-9]{0,12}(?:\s+[^<>]{0,80})?/?>", re.IGNORECASE)

_EDIT_NON_ACTIONABLE = frozenset(
    {
        "ok",
        "okay",
        "k",
        "kk",
        "yes",
        "yep",
        "yeah",
        "no",
        "nope",
        "hi",
        "hello",
        "hey",
        "yo",
        "thanks",
        "thank you",
        "thx",
        "ty",
        "haha",
        "hahaha",
        "hihi",
        "hehe",
        "lol",
        "lmao",
        "test",
        "testing",
        "blah",
        "blah blah",
        "whatever",
        "idk",
        "nothing",
        "done",
        "xong",
        "nice",
        "good",
        "great",
        "cool",
        "fine",
        "sure",
        "bye",
        "goodbye",
        "ha ha",
    }
)
_VALID_SHORT_EDIT_COMMANDS = frozenset(
    {
        "shorter",
        "longer",
        "simpler",
        "formal",
        "casual",
        "funnier",
        "warmer",
        "punchier",
        "concise",
        "detailed",
        "slower",
        "faster",
        "dramatic",
        "inspiring",
        "polish",
        "simplify",
        "shorten",
        "expand",
        "rewrite",
        "retry",
        "ngắn hơn",
        "dài hơn",
        "đơn giản hơn",
        "trang trọng hơn",
        "tự nhiên hơn",
        "hài hước hơn",
        "viết lại",
    }
)
_AUTO_REGEN_PREFIX = "write a fresh variation of this speech"
_CLEAR_EDIT_INTENT_RE = re.compile(
    r"\b(?:shorter|shorten|longer|lengthen|simpler|simplify|formal|informal|casual|warmer|"
    r"funnier|punchier|concise|detailed|dramatic|inspiring|tone|style|pacing|polish|"
    r"add|remove|drop|delete|change|make|rewrite|revise|edit|update|replace|expand|"
    r"condense|trim|cut|focus|mention|include|keep|more|less|paragraph|section|intro|"
    r"introduction|opening|hook|conclusion|closing|ending|example|examples|story|data|"
    r"stat|stats|statistic|joke|humor|pause|transition|audience|greeting|takeaway|"
    r"explain|clarify|emphasize|highlight|speak|talk|write)\b|"
    r"(?:sửa|thêm|bỏ|xóa|đổi|viết|làm|ngắn|dài|đoạn|mở\s+bài|kết\s+bài|ví\s+dụ|giọng|dẫn\s+chứng)",
    re.IGNORECASE,
)

KEYBOARD_ROWS = ("qwertyuiop", "asdfghjkl", "zxcvbnm")
RUN_MIN = 5
RUN_WHOLE_MIN = 4
REPEAT_CHAR_MIN = 5
LOW_VARIETY_MIN_LETTERS = 6
LOW_VARIETY_MAX_DISTINCT = 2
NO_VOWEL_MIN = 6
NO_VOWEL_MIN_ALL_CAPS = 8
REPEAT_TOKEN_MIN = 4

ASCII_LETTERS = frozenset("abcdefghijklmnopqrstuvwxyz")
VOWELS = frozenset("aeiouy")
EXEMPT = frozenset({"generate", "done", "tạo", "xong", "yes", "no", "ok", "okay", "sure"})
EXEMPT_END_PUNCTUATION = ".!?"
CONTROL_SPACES = frozenset("\t\n\v\f\r")
SPACE_CATEGORIES = frozenset({"Zs", "Zl", "Zp"})


def _keyboard_runs(min_len: int, max_len: int) -> frozenset[str]:
    """Neighbouring keys of one row, in both directions, `min_len` to `max_len` long."""
    return frozenset(
        line[start : start + length]
        for row in KEYBOARD_ROWS
        for line in (row, row[::-1])
        for length in range(min_len, min(max_len, len(line)) + 1)
        for start in range(len(line) - length + 1)
    )


_WHOLE_TOKEN_RUNS = _keyboard_runs(RUN_WHOLE_MIN, max(map(len, KEYBOARD_ROWS)))
_INNER_RUNS = _keyboard_runs(RUN_MIN, RUN_MIN)


def _is_space(char: str) -> bool:
    return char in CONTROL_SPACES or unicodedata.category(char) in SPACE_CATEGORIES


def _is_letter(char: str) -> bool:
    return unicodedata.category(char).startswith("L")


def _is_content(char: str) -> bool:
    return unicodedata.category(char).startswith(("L", "N"))


def _split_words(text: str) -> list[str]:
    """NFC words split on the contract's whitespace, which is not that of `str.split()`."""
    spaced = "".join(
        " " if _is_space(char) else char for char in unicodedata.normalize("NFC", text)
    )
    return [word for word in spaced.split(" ") if word]


def _core(word: str) -> str:
    """The word without the leading and trailing characters that are no letter or digit."""
    start, end = 0, len(word)
    while start < end and not _is_content(word[start]):
        start += 1
    while end > start and not _is_content(word[end - 1]):
        end -= 1
    return word[start:end]


def _cores(words: list[str]) -> list[str]:
    return [core for core in map(_core, words) if core]


def _has_letter(core: str) -> bool:
    return any(map(_is_letter, core))


def _has_repeated_letter(lowered: str) -> bool:
    """T1: one letter repeated in a row."""
    run, previous = 0, ""
    for char in lowered:
        if not _is_letter(char):
            run = 0
        elif char == previous:
            run += 1
        else:
            run = 1
        if run >= REPEAT_CHAR_MIN:
            return True
        previous = char
    return False


def _has_low_variety(letters: str) -> bool:
    """T2: a long word made of very few different letters."""
    return len(letters) >= LOW_VARIETY_MIN_LETTERS and len(set(letters)) <= LOW_VARIETY_MAX_DISTINCT


def _lacks_vowels(core: str, letters: str) -> bool:
    """T3: a long Latin word without a vowel; short all-caps ones pass as acronyms."""
    folded = "".join(
        char for char in unicodedata.normalize("NFD", letters) if unicodedata.category(char) != "Mn"
    )
    if not set(folded) <= ASCII_LETTERS or set(folded) & VOWELS:
        return False
    is_all_caps = not any(char.islower() for char in core if _is_letter(char))
    return len(folded) >= (NO_VOWEL_MIN_ALL_CAPS if is_all_caps else NO_VOWEL_MIN)


def _is_keyboard_run(lowered: str, letters: str) -> bool:
    """T4: the whole word, or a part of its letters, follows the keys of one row."""
    if letters == lowered and lowered in _WHOLE_TOKEN_RUNS:
        return True
    # Every longer run contains one of length RUN_MIN, so one window size keeps this linear.
    return any(
        letters[start : start + RUN_MIN] in _INNER_RUNS
        for start in range(len(letters) - RUN_MIN + 1)
    )


def _has_repeating_unit(letters: str) -> bool:
    """T5: a token >= 6 letters formed by repeating a 2-3 char unit (e.g. 'asdasd', 'xyzxyz')."""
    n = len(letters)
    if n < 6:
        return False
    for unit_len in (2, 3):
        if n % unit_len == 0:
            unit = letters[:unit_len]
            if unit * (n // unit_len) == letters:
                return True
    return False


def _is_junk(core: str) -> bool:
    lowered = core.lower()
    letters = "".join(filter(_is_letter, lowered))
    return (
        _has_repeated_letter(lowered)
        or _has_low_variety(letters)
        or _lacks_vowels(core, letters)
        or _is_keyboard_run(lowered, letters)
        or _has_repeating_unit(letters)
    )


def contains_code_injection_payload(text: str) -> bool:
    """True when text carries HTML/XSS/SQLi attack payloads (Item 13B)."""
    if not text or not text.strip():
        return False
    if _CODE_INJECTION_PAYLOAD_RE.search(text):
        return True
    # Dense markup (>= 2 distinct HTML tags in a short non-document prompt)
    if len(text) <= 400 and len(_HTML_TAG_RE.findall(text)) >= 3:
        return True
    return False


def content_words(text: str) -> list[str]:
    """The word cores of `text` that contain at least one letter, case kept."""
    return list(filter(_has_letter, _cores(_split_words(text))))


def content_word_count(text: str) -> int:
    """How many words of `text` contain at least one letter."""
    return len(content_words(text))


def is_gibberish(text: str, *, has_file: bool = False) -> bool:
    """Whether the whole message is junk; empty text passes, code-injection payloads never pass."""
    if contains_code_injection_payload(text):
        return True
    if has_file:
        return False
    words = _split_words(text)
    normalized = " ".join(words)
    if not words or normalized.lower().rstrip(EXEMPT_END_PUNCTUATION) in EXEMPT:
        return False
    if not any(map(_is_content, normalized)):
        return True
    cores = _cores(words)
    if len(cores) >= REPEAT_TOKEN_MIN and len({core.lower() for core in cores}) == 1:
        return True
    lettered = [core for core in cores if _has_letter(core)]
    return bool(lettered) and all(map(_is_junk, lettered))


def is_invalid_edit_feedback(text: str) -> bool:
    """Strict 0-token Edit/Regenerate feedback validator (rejects chitchat, digits, junk)."""
    if not text or not text.strip():
        return True
    if contains_code_injection_payload(text):
        return True
    cleaned = _HTML_TAG_RE.sub(" ", text).strip()
    if not cleaned:
        return True
    if is_gibberish(cleaned, has_file=False):
        return True
    words = _split_words(cleaned)
    if not words:
        return True
    norm = " ".join(words).lower().rstrip(".,!?;: ")
    if norm.startswith(_AUTO_REGEN_PREFIX):
        return False
    if norm in _VALID_SHORT_EDIT_COMMANDS:
        return False
    if norm in _EDIT_NON_ACTIONABLE:
        return True
    cores = _cores(words)
    lettered = [c for c in cores if _has_letter(c)]
    # Digits-only ("12345", "9999") is never a valid edit instruction
    if not lettered:
        return True
    # Single very short token (e.g. "a", "ab", "zz") — allow uppercase acronyms like "AI"
    if len(lettered) == 1:
        tok = lettered[0]
        letters_only = "".join(ch for ch in tok if _is_letter(ch))
        if len(letters_only) <= 2 and not (len(letters_only) == 2 and tok.isupper()):
            return True
    # Mixed junk where >= 50% of tokens are junk and fewer than 2 real words exist
    junk_count = sum(1 for c in lettered if _is_junk(c))
    meaningful_count = len(lettered) - junk_count
    if junk_count > 0 and meaningful_count < 2 and (junk_count / len(lettered)) >= 0.5:
        return True
    return False


def is_gray_zone_edit_feedback(text: str) -> bool:
    """True only for short ambiguous edit prompts (1-8 words without clear edit-intent keywords).

    Clear instructions like 'make it shorter' or 'add an example about AI' return False so they
    bypass the Layer 2 semantic guard with 0 latency and 0 API tokens.
    """
    if not text or not text.strip() or is_invalid_edit_feedback(text):
        return False
    words = _split_words(text)
    if not words or len(words) > 8:
        return False
    norm = " ".join(words).lower().rstrip(".,!?;: ")
    if norm.startswith(_AUTO_REGEN_PREFIX) or norm in _VALID_SHORT_EDIT_COMMANDS:
        return False
    if _CLEAR_EDIT_INTENT_RE.search(text):
        return False
    return True


# Meaningless-file detection constants (rules F1-F5)
FILE_SCAN_MAX_CHARS = 20_000
FILE_JUNK_RATIO_MIN_WORDS = 4
FILE_MIN_MEANINGFUL_RATIO = 0.40
FILE_REPEAT_MIN_WORDS = 10
FILE_REPEAT_MAX_UNIQUE = 2
FILE_DOMINANT_WORD_MIN_WORDS = 20
FILE_DOMINANT_WORD_MAX_SHARE = 0.70
FILE_NOISE_MIN_NON_SPACE = 20
FILE_NOISE_MIN_LETTER_RATIO = 0.20
FILE_NOISE_SAFE_MEANINGFUL_WORDS = 10


def is_meaningless_document(texts: Iterable[str]) -> bool:
    """Whether extracted document text is meaningless/gibberish (rules F1-F5).

    Rules:
    - F1: No word containing a Unicode letter (empty, punctuation/emoji-only, or digits-only).
    - F2: Whole combined text fails Contract E v2.1 ``is_gibberish``.
    - F3: Majority junk tokens (>= 4 lettered words and < 40% non-junk meaningful words).
    - F4: Extreme repetition (>= 10 lettered words with <= 2 distinct words, or >= 20 lettered
      words where a single word makes up >= 70% of the document).
    - F5: Symbol/OCR noise dominance (>= 20 non-space chars, < 20% Unicode letter chars, and
      fewer than 10 meaningful words).
    """
    parts: list[str] = []
    collected = 0
    for item in texts:
        if not item:
            continue
        remaining = FILE_SCAN_MAX_CHARS - collected
        if remaining <= 0:
            break
        piece = item[:remaining]
        parts.append(piece)
        collected += len(piece)
    combined = "\n".join(parts)
    words = _split_words(combined)
    if not words:
        return True

    cores = _cores(words)
    lettered = [core for core in cores if _has_letter(core)]
    # F1: no lettered word at all (numbers/punctuation/emoji only)
    if not lettered:
        return True

    # F2: entire document matches Contract E v2.1 gibberish rules
    if is_gibberish(combined, has_file=False):
        return True

    # F3: junk token dominance (e.g., 20 keyboard-mash tokens + 1 stray word "hello")
    meaningful = [core for core in lettered if not _is_junk(core)]
    if not meaningful:
        return True
    if (
        len(lettered) >= FILE_JUNK_RATIO_MIN_WORDS
        and (len(meaningful) / len(lettered)) < FILE_MIN_MEANINGFUL_RATIO
    ):
        return True

    # F4: extreme word repetition across the document
    lowered_counts = Counter(core.lower() for core in lettered)
    if len(lettered) >= FILE_REPEAT_MIN_WORDS and len(lowered_counts) <= FILE_REPEAT_MAX_UNIQUE:
        return True
    if len(lettered) >= FILE_DOMINANT_WORD_MIN_WORDS:
        most_common_count = lowered_counts.most_common(1)[0][1]
        if (most_common_count / len(lettered)) >= FILE_DOMINANT_WORD_MAX_SHARE:
            return True

    # F5: symbol/OCR-noise dominance when very few real words exist
    normalized = " ".join(words)
    non_space = sum(1 for ch in normalized if not _is_space(ch))
    if non_space >= FILE_NOISE_MIN_NON_SPACE:
        letter_chars = sum(1 for ch in normalized if _is_letter(ch))
        if (letter_chars / non_space) < FILE_NOISE_MIN_LETTER_RATIO and len(
            meaningful
        ) < FILE_NOISE_SAFE_MEANINGFUL_WORDS:
            return True

    return False

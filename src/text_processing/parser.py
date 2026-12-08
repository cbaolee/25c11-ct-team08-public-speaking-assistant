"""Stage 1 sanity gate and Stage 2 text parser."""

import os
import re
import unicodedata
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Literal

from src.app.config import (
    composer_max_words,
    max_text_file_bytes,
    max_text_file_words,
    max_turn_text_chars,
)
from src.app.constants import CONSTANTS

MAX_TEXT_FILE_BYTES = max_text_file_bytes
MAX_TEXT_FILE_WORDS = max_text_file_words
MAX_TURN_TEXT_CHARS = max_turn_text_chars
MAX_TURN_TEXT_WORDS = composer_max_words
CHUNK_MAX_WORDS = int(CONSTANTS["script"].get("chunk_max_words", 180))
CHUNK_OVERLAP_WORDS = int(CONSTANTS["script"].get("chunk_overlap_words", 30))
ALLOWED_DOC_EXTENSIONS = frozenset({".md", ".txt"})
FILE_SIZE_LIMITS_BYTES: dict[str, int] = {
    ".md": MAX_TEXT_FILE_BYTES,
    ".txt": MAX_TEXT_FILE_BYTES,
}
HEADING_PATTERN = re.compile(r"^(#{1,4})\s+(.+)$")
_SENTENCE_BOUNDARY_RE = re.compile(r"(?<=[.!?])\s+")


class DocumentParserError(Exception):
    """Raised when input fails Stage 1 validation."""

    def __init__(self, error_code: str, message: str) -> None:
        super().__init__(message)
        self.error_code, self.message = error_code, message


@dataclass
class DocumentChunk:
    """A text chunk linked to a heading and 1-based page number."""

    chunk_id: int
    heading: str
    page: int
    content: str
    source_kind: Literal["file", "chat"] = "file"
    source_msg_id: str | None = None
    source_file: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _split_long_chunk_text(
    text: str,
    max_words: int = CHUNK_MAX_WORDS,
    overlap_words: int = CHUNK_OVERLAP_WORDS,
) -> list[str]:
    """Split oversized section text into sentence-aligned sub-chunks with word overlap.

    Keeps each chunk within ``all-MiniLM-L6-v2`` (256 wordpieces) and NLI (512 tokens)
    limits so facts in the second half of a long document are never truncated away.
    """
    stripped = text.strip()
    if not stripped:
        return []
    words = stripped.split()
    if max_words <= 0 or len(words) <= max_words:
        return [stripped]

    eff_overlap = max(0, min(overlap_words, max_words // 2))
    # Split into sentence-like units while respecting line breaks
    units: list[str] = []
    for raw_line in stripped.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        for sent in _SENTENCE_BOUNDARY_RE.split(line):
            sent = sent.strip()
            if not sent:
                continue
            sent_words = sent.split()
            if len(sent_words) <= max_words:
                units.append(sent)
            else:
                # Hard-wrap unpunctuated OCR/table blocks by word window
                step = max(1, max_words - eff_overlap)
                for start in range(0, len(sent_words), step):
                    piece = " ".join(sent_words[start : start + max_words])
                    if piece:
                        units.append(piece)
                    if start + max_words >= len(sent_words):
                        break

    if not units:
        return [stripped]

    sub_chunks: list[str] = []
    current: list[str] = []
    current_words = 0

    for unit in units:
        u_words = len(unit.split())
        if current and current_words + u_words > max_words:
            sub_chunks.append(" ".join(current))
            # Seed next window with trailing overlap sentences
            overlap_buf: list[str] = []
            overlap_count = 0
            for prev_unit in reversed(current):
                pw = len(prev_unit.split())
                if overlap_count + pw > eff_overlap and overlap_buf:
                    break
                if pw <= max(eff_overlap, max_words // 2):
                    overlap_buf.append(prev_unit)
                    overlap_count += pw
                if overlap_count >= eff_overlap:
                    break
            current = list(reversed(overlap_buf))
            current_words = sum(len(x.split()) for x in current)
            if current_words + u_words > max_words:
                current = []
                current_words = 0

        current.append(unit)
        current_words += u_words

    if current:
        last_chunk = " ".join(current)
        if not sub_chunks or last_chunk != sub_chunks[-1]:
            sub_chunks.append(last_chunk)

    return sub_chunks


def parse_input_to_chunks(
    raw_text: str | None = None,
    *,
    max_chunk_words: int = CHUNK_MAX_WORDS,
    chunk_overlap_words: int = CHUNK_OVERLAP_WORDS,
) -> list[DocumentChunk]:
    """Parse raw text into size-bounded heading chunks."""
    if not raw_text:
        raise DocumentParserError("missing_input", "Provide raw_text.")
    pages = [{"page": 1, "text": raw_text}]
    chunks: list[DocumentChunk] = []

    def _emit_buffer(buf_lines: list[str], sec_heading: str, sec_page: int) -> None:
        raw_block = "\n".join(buf_lines)
        for part in _split_long_chunk_text(
            raw_block, max_words=max_chunk_words, overlap_words=chunk_overlap_words
        ):
            chunks.append(DocumentChunk(len(chunks) + 1, sec_heading, sec_page, part))

    for item in pages:
        page_num, heading, buf = item["page"], f"Page {item['page']} Overview", []
        for line in item["text"].splitlines():
            s, m = line.strip(), HEADING_PATTERN.match(line.strip())
            if m:
                if buf:
                    _emit_buffer(buf, heading, page_num)
                    buf = []
                heading = re.sub(r"[*_`#]+", "", m.group(2)).strip()
            elif s:
                buf.append(s)
        if buf:
            _emit_buffer(buf, heading, page_num)
    return chunks


def validate_text_file(
    file_path: str,
    max_bytes: int = MAX_TEXT_FILE_BYTES,
    max_words: int = MAX_TEXT_FILE_WORDS,
) -> str:
    """Validate an uploaded .md/.txt file (size, non-binary, UTF-8, word cap) and return text."""
    if not file_path or not os.path.exists(file_path):
        raise DocumentParserError("file_not_found", f"File not found: {file_path}")
    size_bytes = os.path.getsize(file_path)
    if size_bytes <= 0:
        raise DocumentParserError("file_too_small", "Text file is empty.")
    if size_bytes > max_bytes:
        raise DocumentParserError(
            "file_too_large", f"Size ({size_bytes}B) exceeds {max_bytes} bytes."
        )
    raw_bytes = Path(file_path).read_bytes()
    if b"\x00" in raw_bytes:
        raise DocumentParserError("invalid_text_file", "Binary content is not allowed.")
    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise DocumentParserError(
            "invalid_text_encoding", "Text file must be valid UTF-8."
        ) from exc
    if not any(ch.isalnum() for ch in text):
        raise DocumentParserError("empty_document", "Document contains no extractable text.")
    word_count = len(text.split())
    if word_count > max_words:
        raise DocumentParserError(
            "text_too_long", f"Document has {word_count} words (limit: {max_words})."
        )
    return text


def validate_and_parse_document(
    file_path: str,
    filename: str,
) -> list[DocumentChunk]:
    """Validate and parse an uploaded .md or .txt document into heading chunks."""
    ext = Path(filename or file_path).suffix.lower()
    if ext not in ALLOWED_DOC_EXTENSIONS:
        raise DocumentParserError(
            "unsupported_file_type",
            f"Unsupported file type '{ext}'. Allowed: .md, .txt.",
        )
    text = validate_text_file(file_path)
    chunks = parse_input_to_chunks(raw_text=text)
    fallback_heading = Path(filename or file_path).stem or "Document"
    if not chunks:
        chunks = [DocumentChunk(1, fallback_heading, 1, text.strip())]
    else:
        for chunk in chunks:
            if chunk.heading == f"Page {chunk.page} Overview":
                chunk.heading = fallback_heading
    return chunks


def max_bytes_for_extension(filename: str) -> int:
    """Return the per-type byte ceiling for `.md` or `.txt` uploads."""
    ext = Path(filename or "").suffix.lower()
    if ext not in FILE_SIZE_LIMITS_BYTES:
        raise DocumentParserError(
            "unsupported_file_type",
            f"Unsupported file format '{ext}'. Only .md and .txt files are supported.",
        )
    return FILE_SIZE_LIMITS_BYTES[ext]


def validate_turn_text_length(
    text: str,
    *,
    max_chars: int = MAX_TURN_TEXT_CHARS,
    max_words: int = MAX_TURN_TEXT_WORDS,
) -> None:
    """Enforce per-turn NFC character and word limits before moderation or LLM calls."""
    if not text:
        return
    normalized = unicodedata.normalize("NFC", text)
    char_count = len(normalized)
    if char_count > max_chars:
        raise DocumentParserError(
            "text_too_long",
            f"Message is too long ({char_count} characters; maximum {max_chars}).",
        )
    word_count = len(normalized.split())
    if word_count > max_words:
        raise DocumentParserError(
            "text_too_long",
            f"Message has too many words ({word_count} words; maximum {max_words}).",
        )

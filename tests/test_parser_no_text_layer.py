"""Empty text input handling."""

import pytest

from src.text_processing.parser import DocumentParserError, parse_input_to_chunks


def test_missing_input() -> None:
    with pytest.raises(DocumentParserError) as exc:
        parse_input_to_chunks(raw_text="")
    assert exc.value.error_code == "missing_input"


def test_raw_text_branch_is_unchanged() -> None:
    chunks = parse_input_to_chunks(raw_text="# Title\nHello")
    assert chunks[0].heading == "Title" and chunks[0].content == "Hello"

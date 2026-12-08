from src.text_processing.moderation import ContentModerator
from src.text_processing.script_findings import (
    finding_dict,
    layer1_findings,
    split_paragraphs,
    split_sentences,
)


def test_segmentation_and_mapping():
    text = " One! ”Hello.”\n\n Next? "
    paragraphs = split_paragraphs(text)
    assert len(paragraphs) == 2
    assert len(split_sentences(text, paragraphs[0])) == 2


def test_layer1_findings_code_point_offsets():
    text = "\U0001f600 Fine start. This is forbidden here.\n\nAll good."
    findings = layer1_findings(text, ContentModerator(blocked_terms=["forbidden"]))
    assert [text[f.start : f.end] for f in findings] == ["This is forbidden here."]
    data = finding_dict(findings[0])
    assert data["kind"] == "unsafe" and data["scope"] == "sentence"
    assert data["suggestions"] == []


def test_layer1_findings_clean_text():
    assert layer1_findings("Hello world.", ContentModerator(blocked_terms=["forbidden"])) == []

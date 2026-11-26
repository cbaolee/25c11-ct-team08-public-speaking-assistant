import httpx
import pytest

from src.app.key_pool import KeyPool
from src.text_processing.moderation import ContentModerator, Layer2UnavailableError
from src.text_processing.script_validation import (
    CATEGORY_LABELS,
    OpenAIModerationClient,
    ScriptValidator,
    split_paragraphs,
    split_sentences,
)


def validator(handler, keys=None, **kwargs):
    pool = KeyPool("openai", keys or ["secret-key"], cooldown_s=60)
    client = httpx.Client(transport=httpx.MockTransport(handler))
    return ScriptValidator(
        ContentModerator(blocked_terms=["forbidden"]),
        OpenAIModerationClient(pool, "test", client, 7),
        None,
        **kwargs,
    )


def test_clean_and_schema():
    v = validator(
        lambda request: httpx.Response(
            200, json={"results": [{"flagged": False, "categories": {}}]}
        )
    )
    result = v.validate("Hello world.")
    assert result.status == "pass"
    assert result.layer2_provider == "openai"
    assert result.cacheable
    assert "cacheable" not in result.to_dict()
    assert "scores" not in str(result.to_dict())


def test_blocklist_skips_provider():
    v = validator(lambda request: pytest.fail("unexpected request"))
    text = "Hello world. Forbidden words here."
    result = v.validate(text)
    finding = next(f for f in result.findings if f.category == "blocklist")
    assert finding.text == text[finding.start : finding.end] == "Forbidden words here."
    assert result.layer2 == "skipped"


def test_flagged_paragraph():
    v = validator(
        lambda request: httpx.Response(
            200,
            json={
                "results": [
                    {"flagged": False, "categories": {}},
                    {"flagged": True, "categories": {"violence/graphic": True}},
                ]
            },
        )
    )
    result = v.validate("Hello world.\n\nGood morning.")
    finding = next(f for f in result.findings if f.kind == "unsafe")
    assert finding.text == "Good morning."
    assert finding.label == "Graphic violence"


def test_fallback_and_key_rotation():
    class Guard:
        def classify_layer2_chunk(self, text):
            return False, ["S1"]

    calls = []

    def handler(request):
        calls.append(request.headers["authorization"])
        return httpx.Response(429)

    v = validator(handler, ["key-one", "key-two"])
    v.llama_guard = Guard()
    result = v.validate("Hello world.")
    assert len(calls) == 2
    assert result.findings[0].label == "Violent crimes"
    assert result.layer2_provider == "llama_guard"
    assert result.cacheable


def test_fail_open_and_empty():
    v = ScriptValidator(ContentModerator(), None, None)
    assert v.validate("Hello world.").status == "pass_basic"
    with pytest.raises(ValueError):
        v.validate("  ")


def test_language_offsets():
    v = ScriptValidator(ContentModerator(), None, None)
    result = v.validate("😀 Please recieve this message.")
    word = next(f for f in result.findings if f.text == "recieve")
    assert word.start == 9
    assert "receive" in word.suggestions
    result = v.validate("Xin chào các bạn hôm nay.")
    assert any(f.kind == "non_english_passage" for f in result.findings)


def test_segmentation_and_mapping():
    text = " One! ”Hello.”\n\n Next? "
    paragraphs = split_paragraphs(text)
    assert len(paragraphs) == 2
    assert len(split_sentences(text, paragraphs[0])) == 2
    assert all(f"S{i}" in CATEGORY_LABELS for i in range(1, 15))
    assert len([k for k in CATEGORY_LABELS if not k.startswith("S")]) == 13


def test_public_moderator_errors():
    with pytest.raises(Layer2UnavailableError, match="not_configured"):
        ContentModerator().classify_layer2_chunk("hello")

    def timeout(request):
        raise httpx.ReadTimeout("timeout", request=request)

    client = httpx.Client(transport=httpx.MockTransport(timeout))
    guard = ContentModerator(enable_llama_guard=True, ollama_url="http://test", http_client=client)
    with pytest.raises(Layer2UnavailableError, match="timeout"):
        guard.classify_layer2_chunk("hello")


def test_second_batch_falls_back_with_mixed_provider():
    from src.app.constants import CONSTANTS

    config = dict(CONSTANTS["script_validation"], openai_batch_max_items=1)
    calls = []

    def handler(request):
        calls.append(request)
        if len(calls) == 1:
            return httpx.Response(200, json={"results": [{"flagged": False, "categories": {}}]})
        return httpx.Response(503)

    class Guard:
        def classify_layer2_chunk(self, text):
            return True, []

    v = validator(handler, constants=config)
    v.llama_guard = Guard()
    result = v.validate("Hello world.\n\nGood morning.\n\nThank you.")
    assert result.status == "pass"
    assert result.layer2_provider == "mixed"
    assert result.layer2_reason["openai"] == "error"
    assert result.cacheable


def test_unknown_and_accented_word():
    v = ScriptValidator(ContentModerator(), None, None)
    result = v.validate("Hello fl orbxt.")
    assert all(f.text == "fl" or f.text == "orbxt" for f in result.findings)
    result = v.validate("Hello florbxt.")
    assert any(f.kind == "unknown_word" and f.text == "florbxt" for f in result.findings)
    result = v.validate("Hello chào friend.")
    assert any(f.kind == "non_english" and f.text == "chào" for f in result.findings)


def test_all_rate_limited_falls_back_to_guard():
    class Guard:
        def classify_layer2_chunk(self, text):
            return True, []

    v = validator(lambda request: httpx.Response(429), ["key-one", "key-two"])
    v.llama_guard = Guard()
    result = v.validate("Hello world.")
    assert (result.status, result.layer2_provider) == ("pass", "llama_guard")
    assert result.layer2_reason["openai"] == "rate_limited"
    assert v.validate("Hello world.").layer2_reason["openai"] == "rate_limited"


@pytest.mark.parametrize("status", [429, 401, 503])
def test_key_rotation_across_validations(status):
    now = [100.0]
    pool = KeyPool("openai", ["key-one", "key-two"], cooldown_s=60, clock=lambda: now[0])
    calls = []

    def handler(request):
        calls.append(request.headers["authorization"])
        if len(calls) == 1:
            return httpx.Response(status)
        return httpx.Response(200, json={"results": [{"flagged": False, "categories": {}}]})

    client = httpx.Client(transport=httpx.MockTransport(handler))
    v = ScriptValidator(ContentModerator(), OpenAIModerationClient(pool, "test", client, 7), None)
    v.validate("Hello world.")
    assert calls == ["Bearer key-one", "Bearer key-two"]
    calls.clear()
    # The first response in the second validation must succeed.
    client._transport = httpx.MockTransport(
        lambda request: (calls.append(request.headers["authorization"]) or httpx.Response(
            200, json={"results": [{"flagged": False, "categories": {}}]}
        ))
    )
    v.validate("Hello world.")
    assert calls == ["Bearer key-one" if status == 503 else "Bearer key-two"]


def test_debug_logs_exclude_key_and_script(caplog):
    import logging

    v = validator(lambda request: httpx.Response(429), ["private-key-value"])
    with caplog.at_level(logging.DEBUG):
        v.validate("Hello private script content.")
    assert "private-key-value" not in caplog.text
    assert "Hello private script content." not in caplog.text


def test_deadline_preserves_completed_unsafe_finding():
    import threading

    from src.app.constants import CONSTANTS

    release = threading.Event()

    class Guard:
        def classify_layer2_chunk(self, text):
            if text.startswith("Hello"):
                return False, ["S1"]
            release.wait(1)
            return True, []

    config = dict(CONSTANTS["script_validation"], total_timeout_s=0.05)
    v = ScriptValidator(ContentModerator(), None, Guard(), constants=config, clock=lambda: 0.0)
    try:
        result = v.validate("Hello world.\n\nGood morning.")
        assert result.status == "blocked"
        assert any(f.kind == "unsafe" for f in result.findings)
        assert result.layer2_reason["llama_guard"] == "timeout"
        assert not result.cacheable
    finally:
        release.set()


@pytest.mark.parametrize(("error", "reason"), [
    ("request_failed", "unreachable"), ("http_status", "error"),
    ("timeout", "timeout"), (None, "not_configured"),
])
def test_guard_error_reasons(error, reason):
    class Guard:
        def classify_layer2_chunk(self, text):
            raise Layer2UnavailableError(error)

    v = ScriptValidator(ContentModerator(), None, Guard() if error else None)
    for text, status in [("Hello world.", "pass_basic"), ("Please recieve this.", "blocked")]:
        result = v.validate(text)
        assert result.status == status
        assert result.layer2_reason["llama_guard"] == reason


def test_guard_unsafe_without_codes():
    class Guard:
        def classify_layer2_chunk(self, text):
            return False, []

    result = ScriptValidator(ContentModerator(), None, Guard()).validate("Hello world.")
    finding = next(f for f in result.findings if f.kind == "unsafe")
    assert finding.category is None and finding.label == "Unsafe content"


def test_all_category_labels():
    openai = {"harassment", "harassment/threatening", "hate", "hate/threatening", "illicit",
              "illicit/violent", "self-harm", "self-harm/intent", "self-harm/instructions",
              "sexual", "sexual/minors", "violence", "violence/graphic"}
    assert set(CATEGORY_LABELS) == openai | {f"S{i}" for i in range(1, 15)}
    assert all(isinstance(label, str) and label for label in CATEGORY_LABELS.values())


def test_emoji_before_misspelling_offsets():
    text = "🎤 Please recieve this message."
    result = ScriptValidator(ContentModerator(), None, None).validate(text)
    finding = next(f for f in result.findings if f.text == "recieve")
    assert finding.start == text.index("recieve")
    assert text[finding.start:finding.end] == "recieve"


@pytest.mark.parametrize("text", [
    "2026 3rd $5 40% 10:30", "AI NASA HCMUS", "I met Linh today.",
    "Linh is kind. I like Linh.", "don't it's students' don’t", "well-known",
    "https://example.com hello@example.com", "“Hello” — world.",
])
def test_language_exclusions(text):
    result = ScriptValidator(ContentModerator(), None, None).validate(text)
    assert not result.findings


def test_vietnamese_sentence_is_single_passage():
    text = "Tôi rất thích học tiếng Anh mỗi ngày."
    result = ScriptValidator(ContentModerator(), None, None).validate(text)
    assert len(result.findings) == 1
    assert result.findings[0].kind == "non_english_passage"


def test_oversized_paragraph_sentence_requests_and_offsets():
    import json

    from src.app.constants import CONSTANTS

    config = dict(CONSTANTS["script_validation"], openai_batch_max_chars=20)
    requests = []

    def handler(request):
        items = json.loads(request.content)["input"]
        requests.append(items)
        return httpx.Response(200, json={"results": [
            {"flagged": True, "categories": {"violence": True}} for _ in items
        ]})

    text = "Hello world. Good morning. Thank you."
    result = validator(handler, constants=config).validate(text)
    assert len(requests) > 1
    assert all(f.scope == "sentence" and text[f.start:f.end] == f.text for f in result.findings)


def test_serialization_contract():
    result = ScriptValidator(ContentModerator(), None, None).validate("Hello world.")
    data = result.to_dict()
    assert data["schema_version"] == "1.0"
    assert "cacheable" not in str(data) and "category_scores" not in str(data)


def test_layer1_hit_is_cacheable_and_skips_http():
    result = validator(lambda request: pytest.fail("unexpected request")).validate("Forbidden.")
    assert result.layer2 == "skipped"
    assert result.cacheable


def test_validation_cache_ttl_and_lru():
    from src.text_processing.script_validation import ValidationCache

    now = [0]
    cache = ValidationCache(2, 10, clock=lambda: now[0])
    cache.put("a", 1)
    cache.put("b", 2)
    assert cache.get("a") == 1
    cache.put("c", 3)
    assert cache.get("b") is None
    now[0] = 10
    assert cache.get("a") is None


def test_validation_cache_key_exact_text_and_version(monkeypatch):
    from src.text_processing import script_validation as validation

    def key(text, model="model"):
        return validation.validation_cache_key(text, openai_model=model, guard_model="guard")
    original = key("Hello world.")
    assert original != key("Hello  world.")
    assert original != key("Hello world.", "other")
    monkeypatch.setattr(validation, "VALIDATOR_VERSION", "different")
    assert original != key("Hello world.")


@pytest.mark.parametrize("text", [
    "La vie est belle.",
    "Je pense que c'est une bonne id\u00e9e.",
    "El perro es muy grande y bonito.",
    "Der Hund ist sehr gro\u00df und nicht klein.",
])
def test_foreign_function_words_flag_sentence(text):
    result = ScriptValidator(ContentModerator(), None, None).validate(text)
    assert len(result.findings) == 1
    finding = result.findings[0]
    assert (finding.kind, finding.scope, finding.start, finding.end, finding.text) == (
        "non_english_passage", "sentence", 0, len(text), text
    )


@pytest.mark.parametrize("text", [
    "We ordered the soup \u00e0 la carte at the restaurant.",
    "Lana Del Rey sings La Vie en Rose tonight.",
])
def test_english_with_loanwords_is_not_foreign_passage(text):
    result = ScriptValidator(ContentModerator(), None, None).validate(text)
    assert all(f.kind != "non_english_passage" for f in result.findings)


def test_mixed_language_sentence_offsets():
    text = "This is fine. La vie est belle."
    result = ScriptValidator(ContentModerator(), None, None).validate(text)
    assert len(result.findings) == 1
    finding = result.findings[0]
    assert finding.kind == "non_english_passage"
    assert finding.start == text.index("La")
    assert finding.end == len(text)
    assert text[finding.start:finding.end] == "La vie est belle."


def test_derived_words_and_misspellings():
    v = ScriptValidator(ContentModerator(), None, None)
    assert not v.validate(
        "The relationalities, heteronormativity, relationality and normativities matter."
    ).findings
    findings = v.validate("I recieve the letter.").findings
    assert any(f.kind == "misspelled" and f.text == "recieve" and "receive" in f.suggestions
               for f in findings)
    assert any(f.text == "xqzt" for f in v.validate("The xqzt is here.").findings)

def test_morphology_does_not_hide_common_misspellings():
    # A word one edit away from a dictionary word stays a spelling finding even when a
    # stem + suffix split would make it look like a derived word (review of 26/11).
    v = ScriptValidator(ContentModerator(), None, None)
    for word, expected in [
        ("runing", "running"),
        ("buyed", "buyer"),
        ("comming", "coming"),
        ("begining", "beginning"),
        ("overed", "covered"),
    ]:
        result = v.validate(f"We talk about {word} today.")
        finding = next(f for f in result.findings if f.text == word)
        assert finding.kind == "misspelled"
        assert expected in finding.suggestions


def test_morphology_accepts_rare_derived_words():
    v = ScriptValidator(ContentModerator(), None, None)
    for word in ["intersectionality", "cisnormativity", "normativities", "decolonization"]:
        result = v.validate(f"We talk about {word} today.")
        assert not [f for f in result.findings if f.text == word]

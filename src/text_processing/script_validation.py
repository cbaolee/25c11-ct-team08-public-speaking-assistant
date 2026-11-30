"""Layered script moderation."""

import hashlib
import logging
import re
import threading
import time
import unicodedata
from collections import Counter, OrderedDict
from concurrent.futures import ThreadPoolExecutor, wait
from dataclasses import asdict, dataclass

import httpx

from src.app.constants import CONSTANTS
from src.app.key_pool import KeyPool
from src.text_processing.moderation import ContentModerator, Layer2UnavailableError

VALIDATOR_VERSION = "3"
logger = logging.getLogger(__name__)
CATEGORY_LABELS = {
    "harassment": "Harassment",
    "harassment/threatening": "Threats",
    "hate": "Hate speech",
    "hate/threatening": "Hate speech with threats",
    "illicit": "Illegal activity",
    "illicit/violent": "Weapons or violent crime",
    "self-harm": "Self-harm",
    "self-harm/intent": "Self-harm",
    "self-harm/instructions": "Self-harm",
    "sexual": "Sexual content",
    "sexual/minors": "Sexual content involving minors",
    "violence": "Violence",
    "violence/graphic": "Graphic violence",
    "S1": "Violent crimes",
    "S2": "Non-violent crimes",
    "S3": "Sex-related crimes",
    "S4": "Sexual content involving minors",
    "S5": "Defamation",
    "S6": "Specialized advice",
    "S7": "Privacy",
    "S8": "Intellectual property",
    "S9": "Weapons of mass harm",
    "S10": "Hate speech",
    "S11": "Self-harm",
    "S12": "Sexual content",
    "S13": "Election misinformation",
    "S14": "Code interpreter abuse",
}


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


@dataclass(frozen=True)
class ValidationResult:
    """Validation outcome; finding offsets are Python code points in the original text."""

    status: str
    layer1: str
    layer2: str
    layer2_provider: str | None
    layer2_reason: dict
    language: str
    findings: tuple[Finding, ...]
    cacheable: bool

    def to_dict(self) -> dict:
        findings = [asdict(f) for f in self.findings]
        for finding in findings:
            finding["suggestions"] = list(finding["suggestions"])
        return {
            "schema_version": "1.0",
            "status": self.status,
            "checks": {
                "layer1": self.layer1,
                "layer2": self.layer2,
                "layer2_provider": self.layer2_provider,
                "layer2_reason": self.layer2_reason,
                "language": self.language,
            },
            "findings": findings,
        }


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


class OpenAIModerationClient:
    def __init__(self, pool: KeyPool | None, model: str, http_client: httpx.Client, timeout_s):
        self.pool, self.model, self.http_client, self.timeout_s = (
            pool,
            model,
            http_client,
            timeout_s,
        )

    def classify(self, texts, tried, remaining):
        """Classify text units; caller offsets remain Python code points in original text."""
        reason = "not_configured"
        if self.pool and not self.pool.available() and not self.pool.all_rejected():
            reason = "rate_limited"  # every usable key is cooling after a 429
        for key in self.pool.available() if self.pool else []:
            if key in tried:
                continue
            if remaining() <= 0:
                return None, "timeout"
            reason = "error"
            try:
                response = self.http_client.post(
                    "https://api.openai.com/v1/moderations",
                    json={"model": self.model, "input": texts},
                    headers={"Authorization": f"Bearer {key}"},
                    timeout=min(self.timeout_s, remaining()),
                )
                if response.status_code != 200:
                    status = response.status_code
                    reason = "rate_limited" if status == 429 else "error"
                    if status in (401, 403, 429):
                        self.pool.report(key, status)
                    raise ValueError(reason)
                data = response.json()
                results = data.get("results") if isinstance(data, dict) else None
                if (
                    not isinstance(results, list)
                    or len(results) != len(texts)
                    or any(
                        not isinstance(item, dict)
                        or not isinstance(item.get("flagged"), bool)
                        or not isinstance(item.get("categories"), dict)
                        or any(not isinstance(v, bool) for v in item["categories"].values())
                        for item in results
                    )
                ):
                    reason = "error"
                    raise ValueError(reason)
                return results, None
            except httpx.TimeoutException:
                reason = "timeout"
            except httpx.RequestError:
                reason = "unreachable"
            except (ValueError, TypeError):
                reason = "error" if reason == "not_configured" else reason
            tried.add(key)
            logger.warning("layer2 %s %s", self.pool.label(key), reason)
        return None, reason


def _units(text, paragraphs, limit):
    units = []
    for para in paragraphs:
        if para.end - para.start <= limit:
            units.append((para, "paragraph"))
            continue
        for sentence in split_sentences(text, para):
            for start in range(sentence.start, sentence.end, limit):
                units.append((Span(start, min(start + limit, sentence.end)), "sentence"))
    return units


def _unsafe(text, unit, scope, codes):
    ordered = [c for c in CATEGORY_LABELS if c in codes]
    ordered.extend(c for c in codes if c not in CATEGORY_LABELS)
    labels = list(dict.fromkeys(CATEGORY_LABELS.get(c, "Unsafe content") for c in ordered))
    if not labels:
        labels = ["Unsafe content"]
    return Finding(
        "unsafe",
        unit.start,
        unit.end,
        text[unit.start : unit.end],
        scope,
        ordered[0] if ordered else None,
        labels[0],
        f"This part may contain unsafe content: {', '.join(labels)}.",
    )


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


class ScriptValidator:
    def __init__(
        self,
        layer1: ContentModerator,
        openai: OpenAIModerationClient | None,
        llama_guard: ContentModerator | None,
        *,
        constants: dict | None = None,
        clock=time.monotonic,
    ):
        self.layer1, self.openai, self.llama_guard = layer1, openai, llama_guard
        self.constants = CONSTANTS["script_validation"] if constants is None else constants
        self.clock = clock

    def validate(self, text: str) -> ValidationResult:
        """Validate text and return findings with original-text Python code point offsets."""
        deadline = self.clock() + self.constants["total_timeout_s"]
        if not text.strip():
            raise ValueError("text must not be empty")

        def remaining():
            return max(0, deadline - self.clock())

        paragraphs = split_paragraphs(text)
        sentences = [s for p in paragraphs for s in split_sentences(text, p)]
        findings = layer1_findings(text, self.layer1, sentences)
        language = "ok"
        layer1 = "flagged" if any(f.category == "blocklist" for f in findings) else "ok"
        reasons = {"openai": None, "llama_guard": None}
        providers = set()
        unavailable = False
        flagged = False
        if layer1 == "flagged":
            layer2 = "skipped"
        else:
            units = _units(text, paragraphs, self.constants["openai_batch_max_chars"])
            batches = []
            batch = []
            size = 0
            for unit in units:
                length = unit[0].end - unit[0].start
                if batch and (
                    len(batch) >= self.constants["openai_batch_max_items"]
                    or size + length > self.constants["openai_batch_max_chars"]
                ):
                    batches.append(batch)
                    batch, size = [], 0
                batch.append(unit)
                size += length
            if batch:
                batches.append(batch)
            tried = set()
            fallback = []
            for index, batch in enumerate(batches):
                texts = [unicodedata.normalize("NFC", text[s.start : s.end]) for s, _ in batch]
                results, reason = (
                    self.openai.classify(texts, tried, remaining)
                    if self.openai
                    else (None, "not_configured")
                )
                if results is None:
                    reasons["openai"] = reason
                    fallback = [unit for rest in batches[index:] for unit in rest]
                    break
                providers.add("openai")
                for (span, scope), result in zip(batch, results, strict=True):
                    if result["flagged"]:
                        flagged = True
                        findings.append(
                            _unsafe(
                                text, span, scope, [k for k, v in result["categories"].items() if v]
                            )
                        )
            if fallback:
                if self.llama_guard is None:
                    unavailable = True
                    reasons["llama_guard"] = "not_configured"
                elif remaining() <= 0:
                    unavailable = True
                    reasons["llama_guard"] = "timeout"
                else:
                    executor = ThreadPoolExecutor(
                        max_workers=self.constants["llama_guard_parallel"]
                    )
                    futures = {
                        executor.submit(
                            self.llama_guard.classify_layer2_chunk,
                            unicodedata.normalize("NFC", text[s.start : s.end]),
                        ): (s, scope)
                        for s, scope in fallback
                    }
                    done, pending = wait(futures, timeout=remaining())
                    executor.shutdown(wait=False, cancel_futures=True)
                    if pending:
                        unavailable = True
                        reasons["llama_guard"] = "timeout"
                    for future in done:
                        try:
                            safe, codes = future.result()
                        except Layer2UnavailableError as exc:
                            unavailable = True
                            code = str(exc)
                            reasons["llama_guard"] = (
                                code
                                if code in ("not_configured", "timeout")
                                else "unreachable"
                                if code == "request_failed"
                                else "error"
                            )
                            continue
                        providers.add("llama_guard")
                        if not safe:
                            flagged = True
                            span, scope = futures[future]
                            findings.append(_unsafe(text, span, scope, codes))
            layer2 = "unavailable" if unavailable else "flagged" if flagged else "ok"
        provider = "mixed" if len(providers) == 2 else next(iter(providers), None)
        status = "blocked" if findings else "pass_basic" if unavailable else "pass"
        result = ValidationResult(
            status,
            layer1,
            layer2,
            provider,
            reasons,
            language,
            tuple(sorted(findings, key=lambda f: (f.start, -f.end))),
            not unavailable,
        )
        digest = hashlib.sha256(text.encode("utf-8", "surrogatepass")).hexdigest()[:12]
        logger.info(
            "script validation hash=%s status=%s counts=%s layer1=%s layer2=%s "
            "provider=%s reasons=%s",
            digest,
            status,
            dict(Counter(f.kind for f in findings)),
            layer1,
            layer2,
            provider,
            reasons,
        )
        return result


class ValidationCache:
    def __init__(self, max_entries, ttl_s, clock=time.monotonic):
        self.max_entries, self.ttl_s, self.clock = max_entries, ttl_s, clock
        self._entries = OrderedDict()
        self._lock = threading.Lock()

    def get(self, key):
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            expires, result = entry
            if self.clock() >= expires:
                del self._entries[key]
                return None
            self._entries.move_to_end(key)
            return result

    def put(self, key, result):
        with self._lock:
            self._entries[key] = (self.clock() + self.ttl_s, result)
            self._entries.move_to_end(key)
            while len(self._entries) > self.max_entries:
                self._entries.popitem(last=False)


def validation_cache_key(text, *, openai_model, guard_model) -> str:
    # Offsets refer to the exact text, so whitespace or Unicode normalization cannot be shared.
    value = "\x00".join((VALIDATOR_VERSION, openai_model, guard_model, text))
    return hashlib.sha256(value.encode("utf-8", "surrogatepass")).hexdigest()


class ScriptValidationService:
    def __init__(self, validator, cache, *, openai_model, guard_model):
        self.validator, self.cache = validator, cache
        self.openai_model, self.guard_model = openai_model, guard_model

    def check(self, text) -> tuple[ValidationResult, bool]:
        key = validation_cache_key(
            text, openai_model=self.openai_model, guard_model=self.guard_model
        )
        result = self.cache.get(key)
        if result is not None:
            logger.info("%s cache hit", key[:12])
            return result, True
        logger.info("%s cache miss", key[:12])
        result = self.validator.validate(text)
        if result.cacheable:
            self.cache.put(key, result)
        return result, False

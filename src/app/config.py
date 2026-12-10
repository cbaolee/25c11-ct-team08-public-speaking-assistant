import json
import re
from pathlib import Path
from typing import Annotated
from urllib.parse import urlparse

from pydantic import BaseModel, Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

from src.app.constants import CONSTANTS

# The one .env of the project, at the repo root. A fixed path, so the server and the tests
# read the same file whatever folder the command is started from.
REPO_ROOT = Path(__file__).resolve().parents[2]
ENV_FILE = REPO_ROOT / ".env"
# Supabase shows these API URLs too; SUPABASE_URL must be the project URL without them.
_SUPABASE_API_SUFFIXES = ("/rest/v1", "/auth/v1", "/storage/v1")

# Tunable values come from app_constants.toml (see that file for what each one means).
_storage = CONSTANTS["storage"]
_audio = CONSTANTS["audio"]
_script = CONSTANTS["script"]
_web = CONSTANTS["web"]

IDEMPOTENCY_PENDING_LEASE_S = int(CONSTANTS["idempotency"]["pending_lease_s"])

MIN_ACCURACY = _audio["min_accuracy"]
MIN_SEMANTIC = _audio["min_semantic"]
SEMANTIC_GATE_MAX_ACCURACY = _audio["semantic_gate_max_accuracy"]
max_audio_seconds = _audio["max_audio_seconds"]
baseline_min_seconds = _audio["baseline_min_seconds"]
baseline_max_seconds = _audio["baseline_max_seconds"]
max_script_words = _script["max_script_words"]
max_script_chars = _script["max_script_chars"]
max_turn_text_chars = _script["max_turn_text_chars"]
composer_max_words = _web["composer_max_words"]
max_text_file_bytes = _script["max_text_file_bytes"]
max_text_file_words = _script["max_text_file_words"]
slot_fill_min_words = _script["slot_fill_min_words"]
slot_fill_max_words = _script["slot_fill_max_words"]
topic_suggest_top_k = _script["topic_suggest_top_k"]
topic_suggest_min_score = float(_script["topic_suggest_min_score"])
retrieval_min_score = float(_script["retrieval_min_score"])
citation_min_support_score = float(_script["citation_min_support_score"])
context_window_max_chars = _script["context_window_max_chars"]
context_window_max_entries = _script["context_window_max_entries"]
context_compaction_keep_recent = _script["context_compaction_keep_recent"]
context_compaction_max_summary_chars = _script["context_compaction_max_summary_chars"]
default_compaction_model = str(_script["groq_compaction_model"])
groq_prompt_guard_models: tuple[str, ...] = tuple(
    str(m).strip()
    for m in _script.get(
        "groq_prompt_guard_models",
        ["meta-llama/llama-prompt-guard-2-86m", "meta-llama/llama-prompt-guard-2-22m"],
    )
    if str(m).strip()
)
groq_prompt_guard_timeout_s = float(_script.get("groq_prompt_guard_timeout_s", 4.0))
groq_prompt_guard_max_chars = int(_script.get("groq_prompt_guard_max_chars", 1800))
groq_prompt_guard_threshold = float(_script.get("groq_prompt_guard_threshold", 0.85))
default_safeguard_model = str(_script.get("groq_safeguard_model", "")).strip()
edit_guard_timeout_s = float(_script.get("edit_guard_timeout_s", 2.0))
edit_guard_max_tokens = int(_script.get("edit_guard_max_tokens", 48))
edit_guard_max_wait_s = float(_script.get("edit_guard_max_wait_s", 1.0))
chat_session_store_capacity = int(_script["chat_session_store_capacity"])
chat_session_ttl_s = float(_script["chat_session_ttl_s"])
slot_coverage_min_score = float(_script["slot_coverage_min_score"])
slot_coverage_ready_threshold = float(_script["slot_coverage_ready_threshold"])
free_topic_min_words = int(_script["free_topic_min_words"])
free_topic_thesis_min_words = int(_script["free_topic_thesis_min_words"])
compaction_max_tokens = int(_script["compaction_max_tokens"])
turn1_max_tokens = int(_script["turn1_max_tokens"])
followup_max_tokens = int(_script["followup_max_tokens"])
compaction_temperature = float(_script["compaction_temperature"])
turn1_temperature = float(_script["turn1_temperature"])
followup_temperature = float(_script["followup_temperature"])
followup_legacy_temperature = float(_script["followup_legacy_temperature"])
qa_limiter_max_wait_s = float(_script["qa_limiter_max_wait_s"])
qa_max_missing_items_display = int(_script["qa_max_missing_items_display"])
context_entry_reserve_chars = int(_script["context_entry_reserve_chars"])
context_entry_min_cap_chars = int(_script["context_entry_min_cap_chars"])
context_compaction_min_summary_chars = int(_script["context_compaction_min_summary_chars"])
compaction_low_signal_max_words = int(_script["compaction_low_signal_max_words"])
citable_note_min_words = int(_script["citable_note_min_words"])
pipeline_cache_max_size = int(_script["pipeline_cache_max_size"])
script_jobs_max_capacity = int(_script["script_jobs_max_capacity"])
chat_turn_jobs_max_capacity = int(_script["chat_turn_jobs_max_capacity"])
upload_read_chunk_bytes = int(_script["upload_read_chunk_bytes"])
moderation_max_chunks = int(_script["moderation_max_chunks"])
suggest_query_max_chunks = int(_script["suggest_query_max_chunks"])
eta_buffer_s = _script["eta_buffer_s"]
generate_stage_base_s = float(_script["generate_stage_base_s"])
generate_stage_per_min_s = float(_script["generate_stage_per_min_s"])
section_timeout_s = float(_script["section_timeout_s"])
generation_job_deadline_s = float(_script["generation_job_deadline_s"])
section_max_tokens_multiplier = float(_script["section_max_tokens_multiplier"])
section_max_tokens_buffer = int(_script["section_max_tokens_buffer"])
script_target_wpm = int(_script["script_target_wpm"])
chat_turn_step_durations = {k: float(v) for k, v in _script["chat_turn_step_durations"].items()}
generate_stage_durations = {k: float(v) for k, v in _script["generate_stage_durations"].items()}
max_upload_bytes = _storage["max_upload_bytes"]
max_saved_scripts = _storage["max_saved_scripts"]
script_title_max_chars = _storage["script_title_max_chars"]
max_list_page_size = _storage["max_list_page_size"]
avatar_max_bytes = _storage["avatar_max_bytes"]
avatar_size_px = _storage["avatar_size_px"]
avatar_max_side_px = _storage["avatar_max_side_px"]
# Whole request body (file + form fields). Larger bodies get 413 before they are read.
max_request_bytes = max_upload_bytes + 1024 * 1024
allowed_formats = ["wav", "mp3", "ogg", "flac", "matroska", "webm", "m4a"]

decode_timeout_s = _audio["decode_timeout_s"]
duration_cap_margin_s = _audio["duration_cap_margin_s"]

MIN_PAUSE_S = _audio["min_pause_s"]

stt_connect_timeout_s = _audio["stt_connect_timeout_s"]
stt_read_timeout_s = _audio["stt_read_timeout_s"]


def validate_list_limits(page_size: int, saved_scripts: int) -> None:
    """Stop start-up when one list call could not return every saved script."""
    if page_size < saved_scripts:
        raise RuntimeError(
            f"storage.max_list_page_size ({page_size}) must be >= "
            f"storage.max_saved_scripts ({saved_scripts}) in app_constants.toml"
        )


def _from_toml(section: str, key: str):
    """Default factory: read the value when Settings is built, so .env still wins."""
    return lambda: CONSTANTS[section][key]


def _from_toml_optional(section: str, key: str, fallback: str):
    """Default factory with fallback when a test replaces CONSTANTS with a partial TOML."""
    return lambda: CONSTANTS.get(section, {}).get(key, fallback)


# A comma-separated list in .env ("key1,key2"), not JSON.
KeyList = Annotated[list[str], NoDecode]


def _clean_supabase_url(value: str) -> str:
    """Keep only the project URL (https://<ref>.supabase.co): trailing "/" is removed,
    an API path such as /rest/v1 is refused, because every request would fail later."""
    url = value.strip().rstrip("/")
    if url.lower().endswith(_SUPABASE_API_SUFFIXES):
        raise ValueError(
            "SUPABASE_URL must be the project URL https://<ref>.supabase.co, "
            f"without an API path such as /rest/v1 (got {url!r})"
        )
    return url


CORE_SHARD_REF = "core"  # accounts.shard_ref of users whose sessions stay in SUPABASE_URL
_SHARD_REF = re.compile(r"^[a-z0-9-]+$")


class ShardProject(BaseModel):
    """One shard project (ADR-012): holds the sessions table and the audio, series buckets.

    `ref` is what accounts.shard_ref stores: the first part of the URL host, which never
    changes. `number` is the 1-based position in SUPABASE_SHARDS, only a label for logs and
    project names (psc-shard01 is number 1); it is never stored.
    """

    ref: str
    number: int
    url: str
    service_key: str


def shard_ref_from_url(url: str) -> str:
    """https://hrtwwvdrueanstxjtqki.supabase.co -> "hrtwwvdrueanstxjtqki"."""
    host = urlparse(url).hostname or ""
    ref = host.split(".")[0].lower()
    if not _SHARD_REF.match(ref) or ref == CORE_SHARD_REF:
        raise ValueError(f"SUPABASE_SHARDS: cannot read a project ref from {url!r}")
    return ref


def parse_shards(value: object) -> dict[str, ShardProject]:
    """SUPABASE_SHARDS='{"https://a.supabase.co": "key-a", "https://b.supabase.co": "key-b"}'.

    A JSON object, project URL -> service key. Order does not matter for the data: users are
    stored by project ref, so entries can be added, moved or (when empty) removed freely.
    """
    if isinstance(value, str):
        if not value.strip():
            return {}
        try:
            value = json.loads(value)
        except json.JSONDecodeError as err:
            raise ValueError(
                'SUPABASE_SHARDS must be a JSON object {"<project url>": "<service key>", ...}'
            ) from err
    if not isinstance(value, dict):
        raise ValueError(
            'SUPABASE_SHARDS must be a JSON object {"<project url>": "<service key>", ...}'
        )
    shards: dict[str, ShardProject] = {}
    for number, (raw_url, raw_key) in enumerate(value.items(), start=1):
        if not isinstance(raw_url, str) or not isinstance(raw_key, str) or not raw_key.strip():
            raise ValueError("SUPABASE_SHARDS: every project URL needs a service key")
        url = _clean_supabase_url(raw_url)
        ref = shard_ref_from_url(url)
        if ref in shards:
            raise ValueError(f"SUPABASE_SHARDS lists project {ref} twice")
        shards[ref] = ShardProject(ref=ref, number=number, url=url, service_key=raw_key.strip())
    return shards


class Settings(BaseSettings):
    # Several keys per service: when one runs out of quota the next is used (src/app/key_pool.py)
    cerebras_api_keys: KeyList = []
    cerebras_model: str = ""
    cerebras_fallback_model_1: str = ""
    groq_api_keys: KeyList = []
    groq_llm_model: str = ""
    groq_llm_fallback_model_1: str = ""
    groq_llm_fallback_model_2: str = ""
    groq_compaction_model: str = Field(
        default_factory=_from_toml_optional("script", "groq_compaction_model", "openai/gpt-oss-20b")
    )
    groq_safeguard_model: str = Field(
        default_factory=_from_toml_optional("script", "groq_safeguard_model", "")
    )
    groq_edit_guard_model: str = Field(
        default_factory=_from_toml_optional("script", "groq_edit_guard_model", "qwen/qwen3.8-27b")
    )
    help_model: str = Field(
        default_factory=_from_toml_optional("help", "help_model", "openai/gpt-oss-20b")
    )
    # Empty: the Coach Note model (CEREBRAS_MODEL), see weekly_model_list()
    weekly_model: str = Field(
        default_factory=_from_toml_optional("weekly_report", "weekly_model", "")
    )
    app_env: str = "dev"
    schedule_cron_secret: str = ""
    feedback_discord_webhook_url: str = ""
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    app_url: str = ""

    # Moderation Layer 2 (Ollama / OpenAI-compatible Llama-Guard endpoint)
    ollama_host: str = ""
    ollama_api_key: str = ""
    guard_model: str = "llama-guard3:8b"

    # Speech-to-text providers (Deepgram primary, Gladia fallback)
    deepgram_api_keys: KeyList = []
    gladia_api_keys: KeyList = []

    # Supabase: database and storage
    supabase_url: str = ""
    supabase_service_key: str = ""
    # Extra projects for sessions and their files; empty means everything stays in SUPABASE_URL
    supabase_shards: Annotated[dict[str, ShardProject], NoDecode] = {}
    audio_bucket: str = "audio"
    series_bucket: str = "series"
    baselines_bucket: str = "baselines"
    avatars_bucket: str = "avatars"
    retention_full_sessions: int = Field(
        default_factory=_from_toml("storage", "retention_full_sessions")
    )
    max_compact_sessions: int = Field(default_factory=_from_toml("storage", "max_compact_sessions"))
    signed_url_ttl_s: int = Field(default_factory=_from_toml("storage", "signed_url_ttl_s"))
    baseline_required: bool = True  # no current baseline -> /api/evaluate returns 409
    # `Secure` flag of the refresh-token cookie. Browsers accept Secure cookies on
    # http://localhost, so it stays on in dev; turn off only for plain-http hosts in tests.
    auth_cookie_secure: bool = True

    model_config = SettingsConfigDict(env_file=ENV_FILE, env_file_encoding="utf-8", extra="ignore")

    @field_validator(
        "cerebras_api_keys",
        "groq_api_keys",
        "deepgram_api_keys",
        "gladia_api_keys",
        mode="before",
    )
    @classmethod
    def _split_keys(cls, value: object) -> object:
        """ "k1, k2,,k3" -> ["k1", "k2", "k3"]: split on commas, drop spaces and empty items."""
        if isinstance(value, str):
            value = value.split(",")
        if isinstance(value, (list, tuple)):
            return [str(k).strip() for k in value if str(k).strip()]
        return value

    @field_validator("smtp_port", mode="before")
    @classmethod
    def _default_smtp_port(cls, value: object) -> object:
        return 587 if value == "" else value

    @field_validator("supabase_url")
    @classmethod
    def _check_supabase_url(cls, value: str) -> str:
        return _clean_supabase_url(value)

    @field_validator("groq_compaction_model", mode="before")
    @classmethod
    def _default_compaction_model(cls, value: object) -> str:
        if isinstance(value, str) and value.strip():
            return value.strip()
        return str(CONSTANTS.get("script", {}).get("groq_compaction_model", "openai/gpt-oss-20b"))

    @field_validator("help_model", mode="before")
    @classmethod
    def _default_help_model(cls, value: object) -> str:
        if isinstance(value, str) and value.strip():
            return value.strip()
        return str(CONSTANTS.get("help", {}).get("help_model", "openai/gpt-oss-20b"))

    @field_validator("weekly_model", mode="before")
    @classmethod
    def _default_weekly_model(cls, value: object) -> str:
        if isinstance(value, str) and value.strip():
            return value.strip()
        return str(CONSTANTS.get("weekly_report", {}).get("weekly_model", "")).strip()

    def weekly_model_list(self) -> list[str]:
        """Cerebras models for the Weekly Report, in order, without repeats or empty names."""
        first = self.weekly_model or self.cerebras_model
        models = [m.strip() for m in (first, self.cerebras_fallback_model_1) if m and m.strip()]
        return list(dict.fromkeys(models))

    @field_validator("supabase_shards", mode="before")
    @classmethod
    def _parse_shards(cls, value: object) -> object:
        if isinstance(value, dict) and all(isinstance(v, ShardProject) for v in value.values()):
            return value
        return parse_shards(value)


settings = Settings()


def missing_required_settings(s: Settings) -> list[str]:
    """Names of the required environment variables that are empty.

    STT (Deepgram primary, Gladia fallback) and Groq (script generation) are always required.
    Supabase is required outside dev; in dev, no SUPABASE_URL means the in-memory repositories,
    but a URL without its service key is a mistake.
    """
    required = {
        "DEEPGRAM_API_KEYS": ",".join(s.deepgram_api_keys),
        "GLADIA_API_KEYS": ",".join(s.gladia_api_keys),
        "GROQ_API_KEYS": ",".join(s.groq_api_keys),
    }
    if s.app_env != "dev" or s.supabase_url or s.supabase_shards:
        required["SUPABASE_URL"] = s.supabase_url
        required["SUPABASE_SERVICE_KEY"] = s.supabase_service_key
    return [name for name, value in required.items() if not value.strip()]

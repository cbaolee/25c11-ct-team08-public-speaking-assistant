| Date       | PR / Issue | Tool   | What AI was used for                                                                 |
| ---------- | ---------- | ------ | ------------------------------------------------------------------------------------ |
| 2026-10-30 | PB-05 | Gemini | Generated PoC Flow 1 scaffold (`parser.py`, `sanitizer.py`, `generator.py`) and tests |
| 2026-11-13 | #9 (WP-B2) | Antigravity | Implemented singleton SemanticRetriever and unit tests with offline mock             |
| 2026-11-13 | #9 (WP-B2) | Antigravity | Implemented deterministic citation verification and unit tests                      |
| 2026-11-13 | #9 (WP-B3) | Antigravity | Implemented TokenBucketLimiter in limiter.py and comprehensive unit tests            |
| 2026-11-13 | #9 (WP-B3) | Antigravity | Implemented parse_slots, regex assemble_template, and post-validator tests          |
| 2026-11-13 | #9 (WP-B3) | Antigravity | Implemented slot batching within token budget and 3-model fallback chain             |
| 2026-11-13 | #9 (WP-B3) | Antigravity | Implemented TemplateEngine orchestrator, RAG chunk retrieval, and unit tests        |
| 2026-11-20 | #57 | Antigravity | Implemented ephemeral chat session management, 0-token slot coverage, and unit tests |
| 2026-11-20 | #57 (Phase 2) | Antigravity | Implemented automated test suite for script generation chat scenarios 1-6 and Phase 2 workflow |
| 2026-11-25 | #120 (PR 1/3) | Antigravity | Implemented per-turn input limits, bounded context window, Groq compaction, continuous Q&A loop (Turn 1 can_generate=false / Turn 2+ can_generate=true), processing step telemetry, centralized `[script]` constants in `app_constants.toml`, ADR-014, architecture.md update, and expanded pytest suites |
| 2026-11-28 | #120 / #121 (Dev 2) | Antigravity | Implemented sentence-level citations (`SentenceCitation`), best-excerpt extraction, source provenance (`client_msg_id`, `source_kind`, `source_msg_id`, `source_file`), and unit/scenario/API tests |
| 2026-12-02 | #155 / #152 | Antigravity | Hardened Groq client timeouts/retries (`max_retries=0`, `timeout=45s`, `deadline=120s`, `reasoning_effort`, `max_tokens` headroom), mapped LLM safety refusals (`400 json_validate_failed`) to `422 content_rejected`, and added unit tests |
| 2026-12-02 | #156 / #151 | Antigravity | Derived spoken-friendly `SECTION_PLANS` from `script_target_wpm`, added spoken-style/anti-cliché prompts, deterministic hook rotation, real cross-section continuity, deficit carry-over with optional top-up, accurate `word_count_adjusted` flag handling, and unit tests |
| 2026-12-02 | #157 / #153 | Antigravity | Added narrow Layer 1 prompt-leak and adversarial role-play jailbreak patterns to `ContentModerator` and regression unit tests |

# Architecture

Current structure of Public Speaking Assistant: its parts, what each one does, the data it keeps, and why it is built this way.

## Contents

1. [System overview](#1-system-overview)
2. [Code map](#2-code-map)
3. [Backend application](#3-backend-application)
4. [Script Pipeline](#4-script-pipeline)
5. [Evaluate and Baseline Pipeline](#5-evaluate-and-baseline-pipeline)
6. [Accounts](#6-accounts)
7. [Database and storage](#7-database-and-storage)
8. [Main flows](#8-main-flows)
9. [Security and browser state](#9-security-and-browser-state)
10. [Configuration](#10-configuration)
11. [Operations](#11-operations)
12. [Testing](#12-testing)
13. [Decision records](#13-decision-records)

## 1. System overview

```mermaid
flowchart LR
    Browser["Browser<br/>(index.html + ES modules)"] -->|HTTP / JSON| API["FastAPI app<br/>src/app"]
    API --> Text["Script Pipeline<br/>src/text_processing"]
    API --> Audio["Evaluate / Baseline Pipeline<br/>src/audio_processing"]
    Text -->|LLM| Groq["Groq"]
    API -->|Help Assistant| Groq
    Text -.->|optional| Guard["Llama Guard (Ollama)"]
    API -->|script check| OpenAIMod["OpenAI Moderation"]
    Audio -->|speech-to-text| STT["Deepgram → Gladia"]
    Audio -->|coach note| Cerebras["Cerebras"]
    API -->|repository layer| DB[("Supabase PostgreSQL<br/>core + shards")]
    API -->|repository layer| Store[("Supabase Storage<br/>core + shards")]
    API -->|accounts| AuthSvc["Supabase Auth"]
    API -->|reminders| SMTP["SMTP server"]
    Cron["pg_cron + pg_net"] -->|every 5 min| API
```

| Part | Technology | Responsibility |
| --- | --- | --- |
| Frontend | HTML, CSS, ES modules (no build) | UI served by FastAPI from `src/web/` |
| Backend | Python 3.12, FastAPI | HTTP API, validation, orchestration, background jobs |
| Script Pipeline | PyMuPDF4LLM, sentence-transformers, Groq | Turn a topic, a chat and an optional document into an MC script |
| Evaluate / Baseline Pipeline | FFmpeg, Silero VAD, Parselmouth, jiwer, Deepgram, Gladia | Score a recording against its script and the user's baseline |
| Database | Supabase PostgreSQL | Core: accounts, profiles, baselines, scripts, rate limits, Schedule events, check-ins and reminders. User's shard: sessions (7.6) |
| Object storage | Supabase Storage | Core: avatars, baselines. User's shard: recordings, chart series |
| Accounts | Supabase Auth | Sign up, email codes, log in, token refresh, password change |
| Schedule | FastAPI, pg_cron, SMTP | Practice calendar, server-side check-in, reminder emails |
| Help Assistant | FastAPI, sentence-transformers, Groq | In-app chat about using the app, answered from the Help KB (8.8) |

## 2. Code map

```
db/migration_main/            SQL migrations of the core project, in file order (11.1)
db/migration_shard/           SQL migrations of every shard project (11.1)
scripts/eval_vad.py           Offline check of the VAD settings
data/templates/<topic>/       Script templates, one Markdown file per topic and length
docs/help_kb/                 Help KB: ready answers of the Help Assistant, one Markdown file per question (8.8)
src/app/
├── main.py                   FastAPI app: /health, /api/config, /api/evaluate*, /api/sessions*,
│                             /api/scripts*, /api/scripts/validate, /api/topics, /api/generate-script*,
│                             /api/script-chat/*,
│                             static UI (Cache-Control: no-cache)
├── routes/                   auth.py (/api/auth/*), profile.py (/api/profile*), baselines.py (/api/baseline*),
│                             coach.py (/api/sessions/{id}/coach-note), practice.py (/api/practice/retry),
│                             schedule.py (/api/schedule*, /internal/schedule/reminders/run),
│                             weekly.py (/api/weekly-reports*, /internal/weekly-reports/run)
│                             period_reports.py (/api/monthly-reports*, /api/overview-report,
│                             /internal/monthly-reports/run)
├── schedule/                 rules.py (occurrences, check-in window, reminder time), mailer.py (SMTP reminder
│                             and Weekly Report Email)
├── weekly/                   Weekly Report (8.9): stats.py (sessions and numbers), narrative.py (Cerebras text,
│                             check, rule-based text), plan.py (next week's plan), job.py (build and store)
├── help/                     Help Assistant (8.8): route.py (/api/help/*), kb.py (Help KB and MiniLM search),
│                             prompt.py, llm.py (Groq), check.py (reply check), actions.py (ALLOWED_ACTIONS)
├── auth.py                   AuthProvider: Supabase Auth, or in-memory accounts in dev
├── deps.py                   get_current_user (Bearer token), require_recording_consent
├── config.py                 Settings from .env and app_constants.toml; start-up checks
├── constants.py              Loads app_constants.toml
├── key_pool.py               Several API keys per provider with automatic switching
├── rate_limit.py             In-memory sliding-window limit for Word Coach retries
├── script_limits.py          Input checks and anti-spam limits of /api/generate-script (ADR-015)
├── script_guards.py          Gibberish and category guards of the script routes (ADR-017)
├── uploads.py                Safe upload paths, size-capped saving
├── write_safety.py           Idempotency-Key and If-Match for the write routes (ADR-020)
└── db/
    ├── models.py             Pydantic models, UserPreferences, errors, object paths, cursors
    ├── repositories.py       Repository interfaces (typing.Protocol)
    ├── supabase_repo.py      Supabase implementation
    ├── memory.py             In-memory implementation (tests, local dev)
    ├── sharding.py           ShardRouter: sessions and their files go to the user's shard
    ├── factory.py            get_repos(): picks the implementation and wires the shards
    └── session_helpers.py    Opus encoding, series split/merge, compaction
src/text_processing/          Script Pipeline (4)
├── pipeline.py               ScriptGenerationPipeline: 8 stages, LRU cache, background jobs
├── parser.py                 Stage 1–2: file checks, PDF/text to chunks
├── sanitizer.py              Stage 3: control characters, CID artefacts, broken hyphens
├── moderation.py             Stage 4: blocklist, optional Llama Guard, decision cache
├── input_guard.py            Gibberish guard (ADR-017)
├── category_guard.py         Category guard: local embeddings, Groq for gray cases (ADR-017)
├── script_validation.py      Script check of Use this script: Layer 1, OpenAI Moderation, Llama Guard (ADR-018)
├── source_classifier.py      Separates citable source material from chat instructions
├── template_store.py         Loads data/templates and their frontmatter
├── template_engine.py        Template branch: {{ slot }} parsing, batched slot filling, assembly
├── generator.py              Free-topic branch: multi-section LLM generation
├── retrieval.py              Embedding singleton, top-k chunks, citation check
├── chat_session.py           Script Studio chat: slot coverage, follow-up questions, uploads
├── limiter.py                Per-model RPM/TPM token bucket for Groq
├── groq_pool.py              Groq clients over the key pool
└── contracts.py              Request, result and job types
src/audio_processing/         Evaluate and Baseline Pipeline (5)
├── pipeline.py               evaluate_session(), analyze_baseline()
├── evaluate_jobs.py          Background evaluate jobs, cancel, one per user, server-wide line (ADR-021)
├── progress.py               Stage weights to a percent
├── probe.py, decode.py       Format and length checks; FFmpeg to 16 kHz mono master WAV
├── vad.py                    Silero VAD: speech segments, pauses, pause classes
├── stt.py                    Deepgram, then Gladia, over the key pool
├── text_norm.py              Script and transcript normalisation, fillers, sentences
├── alignment.py              Two-level word alignment (ADR-005)
├── phonetic.py               CMUdict phonetic similarity, homophones, near-miss
├── scoring.py                Accuracy, fluency, pronunciation, semantic, overall (ADR-003)
├── baseline.py               Baseline pause profile, pitch, loudness
├── coach_note.py             LLM coach note with number check and rule-based fallback
├── result_schema.py          EvaluationResult JSON contract (ADR-004)
└── contracts.py              Internal data types
src/web/
├── templates/index.html      Markup only; loads CSS and static/js/main.js
├── static/css/               base, layout, components, screens, auth_otp, schedule, guide, help, mobile (phones, loaded last)
├── static/img/               Logo, favicon, background, Guide pictures
└── static/js/                ES modules, no bundler
    ├── main.js               Start-up, event binding, loadConfig() (GET /api/config → CONFIG)
    ├── theme.js              Sets the light theme on <html> before the first paint
    ├── scrollbar_tint.js     Page scrollbar that takes the colour of what is beside it
    ├── state.js              S (app state), CONFIG (fallback of every [web] key), RENDER
    ├── api.js                fetch wrapper: Bearer token, refresh after 401, writes through write_queue
    ├── write_queue.js        At most max_parallel_writes writes in flight
    ├── local_cache.js        IndexedDB cache per user: Home data, report details, outbox, recordings
    ├── outbox.js, sync.js    Background writes: idempotency key, retries, If-Match, 409 choice (ADR-020)
    ├── nav.js, top_bar.js    Screen switching, header
    ├── nav_drawer.js         Phones: the main nav as a drawer opened by the menu button, with the Nav Tree
    ├── back_nav.js           Close Icons in every window; phones: the Back button steps back, Exit Hint on Home
    ├── mobile_ui.js          Phones (720px and below): Detail Page, Composer, Mine List drawer, Rec Float, Eval Dock, Copy Message, keyboard
    ├── ui.js, utils.js, i18n.js   Shared UI helpers, UI text
    ├── recorder.js, hero_mic.js, mic_device.js   Recording, microphone choice
    ├── charts.js             Report charts
    ├── data.js               Sample scripts and static data
    ├── evaluate_client.js    Result mapping and follow-along maths
    ├── line_numbers.js       Line numbers beside script text
    ├── otp_utils.js, signup_form.js, reset_form.js, script_duplicate.js   Form helpers
    ├── feedback.js           Feedback reports: buildReport, canSend (per-user limits in localStorage), sendReport
    ├── feedback_delivery.js  deliverToTeam(payload) stub; delivery: owned by Backend (8.7)
    ├── guide_snapshots.js    App parts drawn with sample data for the Guide slides
    ├── help_bubble.js        Help Bubble: draggable logo button, snaps to an edge, hides while recording or loading
    ├── help_panel.js         Help Panel: Help Feed, Help Starters, Help Composer, Quota Line (8.8)
    ├── help_actions.js       HELP_ACTIONS: Nav Chip id → label and screen change (also the Report Card buttons)
    ├── report_model.js       Report Card helpers without the page: plan session start, Trend Chart SVG
    ├── report_link.js        /?weekly=<Monday> or /?monthly=<day 1> from the report emails, kept through Log in
    ├── reload_place.js       Reload Place: screen, open report and scroll kept in sessionStorage for a reload
    ├── script_check.js       Script check findings that follow the text while editing
    ├── schedule/             schedule_api, schedule_data (in-memory cache), schedule_model, schedule_store,
    │                         schedule_view, schedule_checkin, schedule_script, schedule_link
    ├── screens/              landing, home, report_card (Report Card, History Tabs
    │                         of past reports), practice, report, history, profile, script_studio,
    │                         script_studio_state, saved_scripts, script_reader, script_check_view, schedule,
    │                         coach_mode, word_coach, guide (Guide TOC, Feature Carousel, Report Flags)
    └── modals/               auth_panel, reset_panel, baseline_gate, settings_modal, profile_modal, confirm,
                              feedback_form (Feedback Form in the Guide and in the Report Modal)
tests/                        pytest: API, pipelines (tests/audio_processing), repositories (tests/db);
                              tests/web: node tests of the browser helpers; tests/fixtures: result JSON
```

## 3. Backend application

| Rule | Reason |
| --- | --- |
| Endpoints get the caller with `Depends(get_current_user)` and storage with `Depends(get_repos)`; they never import `supabase` | One place for identity, one switch between Supabase and memory |
| `user_id` comes only from `get_current_user`, never from the body or query | A user cannot act as someone else |
| Repository calls are synchronous; async endpoints run them in `run_in_threadpool` | Network I/O and Pillow never block the event loop |
| Long work (evaluate, script generation) runs as a job: `202` + `job_id`, then the client polls | Requests stay short; the UI can show progress and cancel |
| Start-up stops when required settings are missing or `max_list_page_size < max_saved_scripts` | Fail early instead of mid-demo |
| Write routes accept `Idempotency-Key`; PATCH routes of profile, scripts and Schedule accept `If-Match` (`write_safety.py`) | A retried write never runs twice; an edit never silently overwrites a newer one ([ADR-020](docs/adr/ADR-020.md)) |
| AnyIO's thread pool has `[server] threadpool_tokens` threads | Long jobs do not keep short requests waiting ([ADR-021](docs/adr/ADR-021.md)) |

### 3.1 Endpoints

| Method and path | Purpose |
| --- | --- |
| `GET /health` | Liveness |
| `GET /api/config` | `[web]` constants plus shared limits (`max_saved_scripts`, `script_title_max_chars`, `max_pdf_size_bytes`, `max_pdf_pages`), so each number is declared once |
| `/api/auth/*` | Accounts (6) |
| `GET`, `PATCH /api/profile` | Profile with `email`, `preferences`, signed `avatar_url`; `preferences` keys are merged, not replaced |
| `PUT`, `DELETE /api/profile/avatar` | Upload (checked by content, resized to square WebP) or remove the avatar |
| `POST /api/baseline` | Analyse a voice sample; on `ok`, store it as the current baseline |
| `GET /api/baseline`, `GET /api/baseline/audio` | Current baseline (or `null`); signed URL of its recording |
| `POST /api/evaluate` | Start an evaluate job against the stored baseline |
| `GET`, `DELETE /api/evaluate/{job_id}` | Job status (`queue_position` while it waits in line) and result; cancel |
| `GET /api/sessions?limit=&cursor=` | Session summaries, newest first, with `next_cursor` |
| `GET`, `DELETE /api/sessions/{id}` | One session (full result and audio URL, or compact summary); delete files then row |
| `GET /api/sessions/{id}/audio` | A new signed URL of the session's recording, for a Report shown from the browser cache |
| `POST /api/sessions/{id}/coach-note` | Coach note for a saved session (5.4) |
| `POST /api/practice/retry` | Word Coach: score one retried word |
| `GET /api/topics` | Template topics for Script Studio |
| `POST /api/script-chat/suggest`, `/select-topic`, `/message` | Script Studio chat (4.3) |
| `POST /api/script-chat/message/jobs`, `GET /api/script-chat/jobs/{job_id}` | Script Studio chat message as a background job |
| `POST /api/generate-script`, `GET /api/generate-script/{job_id}` | Start and poll a script generation job (limits: ADR-015) |
| `POST /api/scripts/validate` | Script check when Use this script is pressed ([ADR-018](docs/adr/ADR-018.md)) |
| `POST`, `GET /api/scripts`; `GET`, `PATCH`, `DELETE /api/scripts/{id}` | Saved scripts (8.4) |
| `GET /api/schedule` | Schedule events of a date range with their check-ins and reminder states |
| `POST /api/schedule/events` | New practice event (one-off or repeating) |
| `PATCH`, `DELETE /api/schedule/events/{id}/occurrences/{day}` | Edit or delete one session, or that session and the ones after it |
| `POST /api/schedule/checkins`, `POST /api/schedule/checkins/{event_id}/{day}/complete` | Check in; mark the session done after a scored practice |
| `POST /api/schedule/auto-complete` | Match a saved practice to the unique eligible occurrence on that date |
| `POST /internal/schedule/reminders/run` | Reminder job, called by pg_cron with `X-Cron-Secret` |
| `POST /api/help/chat` | Help Assistant message (8.8, [ADR-024](docs/adr/ADR-024.md)) |
| `GET /api/help/quota?timezone=` | Help Assistant messages left today |
| `GET /api/weekly-reports/latest` | Latest Weekly Report, or `null` (8.9, [ADR-023](docs/adr/ADR-023.md)) |
| `GET /api/weekly-reports?before=` | Earlier reports, newest first, `page_size` per page with `next_before` |
| `GET /api/weekly-reports/{week_start}` | One report (the Weekly Report Email link); 404 `report_not_found` |
| `DELETE /api/weekly-reports[/{week_start}]` | Delete all or one Weekly Report (kept as a basis `none` row) |
| `POST /internal/weekly-reports/run` | Weekly Report job, called by pg_cron with `X-Cron-Secret` |
| `GET /api/monthly-reports/latest` | Latest Monthly Report, or `null` (8.9, [ADR-025](docs/adr/ADR-025.md)) |
| `GET /api/monthly-reports?before=` | Earlier Monthly Reports, newest first, `page_size` per page with `next_before` |
| `GET /api/monthly-reports/{month_start}` | One Monthly Report (the Monthly Report Email link); 404 `report_not_found` |
| `DELETE /api/monthly-reports[/{month_start}]` | Delete all or one Monthly Report (kept as a basis `none` row) |
| `GET /api/overview-report` | The Overview Report, or `null` |
| `POST /internal/monthly-reports/run` | Monthly and Overview Report job, called by pg_cron with `X-Cron-Secret` |

Idempotency (`Idempotency-Key`): `POST`, `PATCH`, `DELETE /api/scripts*`, `DELETE /api/sessions/{id}`, `PATCH /api/profile`, `POST /api/schedule/events`, `PATCH`, `DELETE /api/schedule/events/{id}/occurrences/{day}`, `POST /api/schedule/checkins*` and `/api/schedule/auto-complete`. A repeat with the same key gets the stored answer with `Idempotent-Replayed: true`. Answers of 5xx and 429 are not kept, so a retry runs. `If-Match` (a row `version`): `PATCH /api/scripts/{id}`, `PATCH /api/profile`, `PATCH /api/schedule/events/{id}/occurrences/{day}`; saved script summaries and Schedule events carry `version`.

Schedule rules ([ADR-016](docs/adr/ADR-016.md), `src/app/schedule/rules.py`, the same values in `schedule_model.js`): dates and times follow the event's own time zone; a session can be checked in from its start for `checkin_window_h` (6) hours, never past midnight; date, time and repeat lock once the reminder time passes, the other details and Delete lock at the start; at most `max_events_per_user` events; one reminder email `reminder_lead_min` (30) minutes before, 08:00 for an all-day session, unless `email_reminders` is off. A successfully scored practice auto-marks one eligible occurrence when category matches (unless the event category is `any`) and the recording meets the planned duration. Saved-script events also require the same script ID; AI-script events accept any AI-generated practice in the matching category and duration. Ambiguous matches are left untouched.

### 3.2 Profile preferences

`profiles.preferences` (jsonb) holds per-user UI settings. `UserPreferences` (`db/models.py`) rejects unknown keys and checks ranges against `app_constants.toml`.

| Key | Type | Rule | Used by |
| --- | --- | --- | --- |
| `follow_wpm` | int | `follow_wpm_min..follow_wpm_max`, multiple of the step | Follow-along speed |
| `follow_wpm_min_choose`, `follow_wpm_max_choose` | int | Same range and step; sent together; min < max | Slider range (Settings) |
| `follow_auto_speed` | bool | Strict boolean | Auto speed on sentence taps |
| `email_reminders` | bool | Strict boolean; missing means on | Schedule reminder emails |
| `email_weekly_report` | bool | Strict boolean; missing means off | Weekly Report Email |
| `timezone` | string | IANA name known to `zoneinfo`; the browser sends it after log in when it differs | The user's week for the Weekly Report |

The SQL function `merge_profile_preferences` merges in one `update`, so two close saves never drop each other's keys.

### 3.3 Error bodies

| Status | Body | When |
| --- | --- | --- |
| 400 | `{"error": "invalid_cursor"}` | Malformed cursor |
| 400 | `{"error_code": "invalid_idempotency_key" \| "invalid_if_match"}` | Key not 8–100 of `A-Z a-z 0-9 _ -`; `If-Match` not a version |
| 401 | `{"detail": "not_authenticated"}` | No valid current user |
| 401 | `{"error_code": "invalid_refresh_token"}` | `/api/auth/refresh` without a valid cookie; the cookie is cleared |
| 403 | `{"error_code": "wrong_password"}` | Wrong current password (password change, account deletion) |
| 403 | `{"error_code": "consent_required"}` | Recording route while recording consent is off |
| 403 | `{"error_code": "origin_mismatch"}` | `/api/auth/refresh` or `/logout` from another site |
| 403 | `{"error_code": "schedule_locked" \| "details_locked"}` | Schedule edit after the reminder time, or edit/delete after the start |
| 404 | `{"error_code": "event_not_found"}` | Unknown Schedule event or another user's event |
| 404 | `{"error": "session_not_found"}` | Unknown session or another user's session |
| 404 | `{"error": "session_audio_not_found"}` | No recording for this session (compact, or another user's) |
| 409 | `{"error_code": "baseline_required"}` | Evaluate without a baseline |
| 409 | `{"error_code": "script_limit_reached", "limit", "count"}` | New saved script at the cap |
| 409 | `{"error_code": "script_duplicate_body" \| "script_duplicate_title", "duplicate_id", "duplicate_title"}` | Same text or title as a saved script |
| 409 | `{"error_code": "version_conflict", "latest"}` | `If-Match` is older than the stored row; `latest` is the row as stored, nothing changed |
| 409 | `{"error_code": "request_in_progress"}` + `Retry-After: 1` | The first request with this `Idempotency-Key` is still running |
| 409 | `{"error_code": "schedule_limit" \| "not_started" \| "window_closed" \| "not_checked_in"}` | Too many events; check-in before the start or after the window; done without a check-in |
| 413 | `{"error_code": "avatar_too_large"}` | Avatar above `avatar_max_bytes` |
| 422 | `{"error_code": "consent_required"}` | Sign up without recording consent |
| 422 | `{"error_code": "otp_invalid" \| "otp_expired" \| "weak_password"}` | Wrong or expired code, short new password |
| 422 | `{"error_code": "avatar_invalid"}` | Not PNG/JPEG/WebP, or a side above `avatar_max_side_px` |
| 422 | `{"error_code": "gibberish_input" \| "category_mismatch", ...}` | Junk chat input, or material that clearly belongs to another category ([ADR-017](docs/adr/ADR-017.md)) |
| 422 | `{"error_code": "content_rejected", "findings", ...}` | Moderation refused the request; `findings` point to the blocked sentences |
| 422 | `{"error_code": "idempotency_key_reused"}` | The `Idempotency-Key` was used for another request (method, path or body) |
| 422 | Validation error | Bad `preferences` value |
| 429 | `{"error_code": "rate_limited"}` | Too many codes or tries for one email or user (7.3), or an evaluate job of the caller is already running |
| 429 | `{"error_code": "rate_limited", "retry_after_s", "reason"}` + `Retry-After` | Script generation limits: `cooldown`, `generate_quota`, `regenerate_quota`, `job_running` (ADR-015) |
| 503 | `{"detail": "auth_unavailable"}` | Supabase Auth unreachable |
| 503 | `{"error_code": "script_validation_unavailable"}` | The script check could not run |
| 503 | `{"error_code": "baseline_not_saved" \| "baseline_unavailable"}` | Baseline could not be saved or loaded |
| 503 | `{"error": "session_storage_unavailable"}`, `{"error_code": "script_storage_unavailable" \| "profile_unavailable" \| "storage_unavailable"}` | Database or storage error; for account deletion nothing after the failed step ran |

## 4. Script Pipeline

Technical analysis: [challenge_analysis.md, Challenge 1](docs/challenge_analysis.md). Moderation layer 2: [ADR-006](docs/adr/ADR-006.md). Guards: [ADR-017](docs/adr/ADR-017.md). Script check: [ADR-018](docs/adr/ADR-018.md).

### 4.1 Stages

`ScriptGenerationPipeline.run()` (`text_processing/pipeline.py`):

```mermaid
flowchart LR
    In["Topic, chat notes,<br/>optional PDF/text"] --> S13["1–3 Validate, parse,<br/>sanitize"]
    S13 --> S4["4 Moderation"]
    S4 --> R{"5 Template for<br/>topic and length?"}
    R -->|yes| T["6T Template branch"]
    R -->|no| L["6L Free-topic branch"]
    T --> S7["7 Post-validation"]
    L --> S7
    S7 --> S8["8 Cache, return"]
```

| Stage | Module | Does |
| --- | --- | --- |
| 1 Validate | `parser.py` | Type, size and page limits (`max_pdf_size_bytes`, `max_pdf_pages`) before any parsing |
| 2 Parse | `parser.py` | PyMuPDF4LLM to Markdown chunks per page; pypdf as fallback; pages without a text layer are reported |
| 3 Sanitize | `sanitizer.py` | Removes control and zero-width characters, `(cid:N)` artefacts; rejoins words broken by line-end hyphens |
| 4 Moderation | `moderation.py` | Layer 1 blocklist (prompt-injection phrases, profanity) always; layer 2 Llama Guard via Ollama only for text that passed layer 1, when enabled; decisions cached by text hash and user |
| 5 Route | `template_store.py` | Template exists for the topic and duration → 6T, else → 6L |
| 6T Template | `template_engine.py` | Fills `{{ slot }}` placeholders in batches that fit Groq's per-model token budget; assembly is plain regex replacement, never Jinja2 |
| 6L Free topic | `generator.py` | Writes the script section by section with the LLM, grounded on retrieved chunks |
| 7 Post-validation | `template_engine.py` | Word count for the chosen duration; warning past the 20-minute audio limit |
| 8 Cache | `pipeline.py` | LRU cache of the result, then the job is marked done |

Before a job starts, `/api/generate-script` checks the input, runs the gibberish guard and the category guard, then counts the anti-spam limits (`script_limits.py`, ADR-015); a request refused by a guard is not counted.

When the learner presses **Use this script** in Practice, `POST /api/scripts/validate` checks the text: Layer 1 rules per sentence, then OpenAI Moderation in batches, Llama Guard for passages still unchecked, and `pass_basic` when neither is reachable (`script_validation.py`). Samples are not checked.

### 4.2 LLM calls

| Rule | Reason |
| --- | --- |
| Model chain `GROQ_LLM_MODEL` → `GROQ_LLM_FALLBACK_MODEL_1` → `_2`; every key is tried for one model before the next model | Free-tier limits differ per model |
| `limiter.py` tracks RPM and TPM per model and waits, or refuses a request larger than the model's TPM | No 429 storms |
| Document text is wrapped in delimiters inside the prompt | A PDF cannot inject instructions |
| `retrieval.py` loads `all-MiniLM-L6-v2` once per process, shared with semantic scoring | One model in memory |
| Older chat entries are compacted with `GROQ_COMPACTION_MODEL` ([ADR-014](docs/adr/ADR-014.md)) | The chat context stays within a bounded window |

### 4.3 Script Studio chat

`chat_session.py` keeps an in-memory chat per user with a 30-minute sliding TTL. Each message checks which template slots the chat and document already cover (cosine similarity, no LLM tokens), groups the rest into at most three questions, and stops asking once the stop rule says the script can be generated. Without the LLM it falls back to a checklist. Uploaded files are parsed and deleted from disk at once.

## 5. Evaluate and Baseline Pipeline

Scoring rubric: [ADR-003](docs/adr/ADR-003.md). Result contract: [ADR-004](docs/adr/ADR-004.md). Alignment and phonetics: [ADR-005](docs/adr/ADR-005.md). Jobs: [ADR-007](docs/adr/ADR-007.md). Technical analysis: [challenge_analysis.md, Challenge 2](docs/challenge_analysis.md).

### 5.1 Stages

`evaluate_session()` (`audio_processing/pipeline.py`). The progress percent is the sum of finished stage weights (`[evaluate_job.stage_weights]`).

| Stage (weight) | Does |
| --- | --- |
| upload (5) | Size cap before reading |
| decode (10) | `probe.py` checks format and length; FFmpeg makes a 16 kHz mono master WAV |
| vad (10) | Silero VAD finds speech segments; too little speech ends here as `insufficient_audio`, before any STT request |
| stt (35) | A 32 kbps Opus copy goes to Deepgram, then Gladia if every Deepgram key failed (the WAV is sent if encoding fails) |
| align (10) | One two-level alignment of transcript to script, shared by every score |
| fluency (5) | Pauses classified with the baseline threshold (0.7 s without one); WPM, hesitations, fillers |
| pitch (10) | Pitch and pronunciation clarity (near-miss words from CMUdict) |
| semantic (10) | Sentence meaning similarity with the shared embedding model |
| save (5) | Session saved (8.1) |

### 5.2 Scores

| Score | From |
| --- | --- |
| Accuracy (A) | Substitutions, deletions, insertions against the script |
| Fluency (F) | Speaking pace, hesitations per minute, filler share |
| Pronunciation (P) | Clarity (near-miss share) and pitch against the baseline |
| Semantic (S) | Mean sentence similarity |
| Overall | `0.4A + 0.3F + 0.2P + 0.1S`; missing if any part is missing, never filled with 0 |

Scores are shown with one decimal, rounded half-up after removing float noise.

### 5.3 Baseline

`analyze_baseline()` measures the median pause and hesitation threshold (fewer than 5 pauses: fixed 0.7 s and flag `baseline_pause_unreliable`), pitch and loudness. Only an `ok` result is stored (8.2).

### 5.4 Coach note

`coach_note.py` sends the scores and marked words to Cerebras and checks the answer: every number must come from the result, the length is capped and the text passes moderation. A failed check or an unreachable provider gives a rule-based note. The note never changes a score ([ADR-008](docs/adr/ADR-008.md)).

### 5.5 Limits

| Limit | Value |
| --- | --- |
| Practice recording | 1,920 s (32 min); the browser stops itself at `max_audio_seconds` and keeps the take |
| Upload | 100 MB; a too-large file gets a hint to send MP3 or M4A |
| Jobs at once | `max_running_global` 1 on the server, `max_running_per_user` 1; others wait in line ([ADR-021](docs/adr/ADR-021.md)) |
| Timeouts | `decode_timeout_s` 90, `stt_connect_timeout_s` 30, `stt_read_timeout_s` 120, client wait `max_wait_s` 360 from the start of the run |
| Measured (32-min recording, 4,000-word script) | 138 s with Deepgram, 118 s with Gladia, then 29 s Opus encoding before saving |

## 6. Accounts

| Part | Role |
| --- | --- |
| `src/app/auth.py` | `SupabaseAuthProvider` (service key, server side) or `MemoryAuthProvider` (dev, tests); `get_auth()` picks one like `get_repos()` |
| `POST /api/auth/signup` | Needs recording consent; creates the account and its `profiles` row (account removed if the profile fails) |
| `/verify-otp`, `/resend-otp` | 6-digit email code to confirm sign up ([ADR-010](docs/adr/ADR-010.md)) |
| `/forgot-password`, `/reset-password` | Recovery code by email; the new password ends every session ([ADR-013](docs/adr/ADR-013.md)) |
| `/login`, `/refresh`, `/logout` | Access token in the body, refresh token in the `psa_refresh` HttpOnly cookie; `/refresh` reads only the cookie |
| `PUT /password`, `DELETE /account` | Re-check the current password ([ADR-011](docs/adr/ADR-011.md)); deletion removes files, then shard session rows, then the auth user |
| `routes/profile.py` | A new display name is copied to the auth user metadata for the email greeting |
| `deps.py` | Verifies the Bearer token; `require_recording_consent` guards recording routes |
| `docs/email_templates/` | Sign-up and reset emails pasted into Supabase; need a custom SMTP server (11.3) |

Unconfirmed accounts are deleted 60 minutes after the last code by a pg_cron job (`0009`).

## 7. Database and storage

### 7.1 Repository layer

```mermaid
flowchart TB
    Routes["Endpoints"] -->|"Depends(get_repos)"| Repos["Repos<br/>profiles · baselines · scripts · sessions · files · accounts · rate_limits · schedule · idempotency · weekly"]
    Repos -.implements.-> Proto["Protocols<br/>repositories.py"]
    Factory["get_repos()"] -->|SUPABASE_URL set| Supa["Supabase*Repo<br/>SupabaseAudioStore"]
    Factory -->|no URL, APP_ENV=dev| Mem["Memory*Repo<br/>MemoryAudioStore"]
    Factory -->|otherwise| Err["StorageError"]
```

| Rule | Reason |
| --- | --- |
| Every repository method takes `user_id` first | Ownership is part of every call |
| `RateLimitRepo.hit(bucket, key, max_hits, window_s)` takes a hashed key | Counts attempts of people not yet logged in |
| `sessions` and `files` are sharded wrappers; endpoints never pick a project | One place decides where a user's data lives (7.6) |
| Supabase and memory versions behave the same | Tests and local runs need no project; production never falls back to memory |
| Missing row and another user's row both return `None` / `False` | No way to probe other users' ids |
| Lists newest first by `(created_at, id)`, cursor based, limit `1..max_list_page_size` | Stable, bounded pages |
| Library errors become `StorageError` (`ConflictError` for duplicates) | Endpoints map one error type to 503 |
| Object paths only from `build_object_path` and `build_avatar_path` | Every file sits in its owner's folder |

### 7.2 Data model

Rationale: [ADR-001](docs/adr/ADR-001.md); `accounts` and shards: [ADR-012](docs/adr/ADR-012.md); Schedule: [ADR-016](docs/adr/ADR-016.md). The diagram shows the core project; in shard projects `sessions` has the same columns without foreign keys.

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : "id"
    AUTH_USERS ||--o| ACCOUNTS : "user_id"
    PROFILES ||--o{ BASELINES : "user_id"
    PROFILES ||--o{ SCRIPTS : "user_id"
    PROFILES ||--o{ SESSIONS : "user_id"
    SCRIPTS |o--o{ SESSIONS : "script_id (set null)"
    BASELINES |o--o{ SESSIONS : "baseline_id (set null)"
    AUTH_USERS ||--o{ SCHEDULE_EVENTS : "user_id"
    SCHEDULE_EVENTS ||--o{ SCHEDULE_CHECKINS : "event_id"
    SCHEDULE_EVENTS ||--o{ SCHEDULE_REMINDERS : "event_id"
    AUTH_USERS ||--o{ WEEKLY_REPORTS : "user_id"
```

| Table | Holds | Rules |
| --- | --- | --- |
| `profiles` | One row per user | `id` = `auth.users.id`; delete cascades; `avatar_path`, `preferences`, `version` |
| `baselines` | Voice baseline measures | One row per user, always `is_current` |
| `scripts` | Saved scripts | `title`, `body`, `content_hash`, `version`; cap `max_saved_scripts`; unique `(user_id, lower(title))` and `(user_id, content_hash)` |
| `sessions` | Practice results | Score columns, `result` JSON, `script_snapshot`, selected `category`; `is_compact`, `mistakes`; in the user's shard |
| `accounts` | Shard of each user | Core only; `shard_ref` set on the first session save; service key only |
| `auth_rate_limits` | Attempt counters | Core only; key = SHA-256 of email or user id; rows older than a day deleted hourly; service key only; also holds the script generation (ADR-015) and Schedule write buckets |
| `schedule_events` | Practice events and their repeat settings | Core only; local dates and times follow the event's IANA time zone; deleting cascades to check-ins and reminders; `version` |
| `schedule_checkins` | First check-in of each session | Core only; `session_id` has no foreign key because the session may be in a shard |
| `schedule_reminders` | Reminder claim of each session | Core only; one row per session prevents a second email; ends as `sent`, `failed` or `skipped` |
| `weekly_reports` | One Weekly Report per user and week | Core only; unique `(user_id, week_start)`, `week_start` a local Monday; `basis` `last_week`, `recent_sessions` or `none` (a week without sessions, never shown); `stats`, `narrative`, `plan` jsonb; `source` `cerebras`, `rule` or `none`; `session_ids` without foreign key (shard); `emailed_at`; the newest `keep_weeks` kept |
| `period_reports` | Monthly Reports (one per user and month) and the Overview Report (one per user) | Core only; `kind` `monthly` or `overview`; unique `(user_id, kind, period_start)`, partial unique `(user_id)` for `overview`; `period_start` day 1 of a local month; `basis` `month`, `all` or `none`; same jsonb columns as `weekly_reports`; the newest `keep_months` Monthly Reports kept |
| `idempotency_keys` | First answer of each write key | Core only; primary key `(user_id, key)`; `request_hash` (SHA-256 of method, path, body), `status` `pending` or `done`, `response_status`, `response`; rows older than 24 hours deleted hourly; service key only |

`version` starts at 1 and the trigger `bump_row_version` adds 1 on every update, so the app never sets it ([ADR-020](docs/adr/ADR-020.md)).

### 7.3 SQL functions

| Function | Migration | Effect | Reason |
| --- | --- | --- | --- |
| `merge_profile_preferences` | `0003` | Merges a jsonb patch into `preferences` | Atomic per-key merge |
| `replace_current_baseline` | `0008` | Switches the current baseline, inserts the new one, deletes old rows | One transaction: a failed insert keeps the old baseline |
| `hit_rate_limit` | `0011` | Adds a hit to `(bucket, key)` in a fixed window, returns whether under the limit | One upsert: parallel requests cannot all slip under |
| `split_schedule_event` | `0014` (first in `0012`) | Ends a series before a day and starts a new one from it, keeping reminder claims | Editing a session and the ones after it in one transaction |
| `weekly_report_candidates` | `0016` | Users whose last full local week has no report yet, with their time zone and that Monday | The Weekly Report job's next users in one query |
| `bump_row_version` (trigger) | `0015` | Adds 1 to `version` on every update of `profiles`, `scripts`, `schedule_events` | A client cannot set a version it did not read |

All are executable by `service_role` only and take `user_id` as a parameter where needed, because the service key bypasses RLS.

### 7.4 Object storage

| Bucket | Content | Path |
| --- | --- | --- |
| `audio` | Practice recording, Opus/WebM 32 kbps, user's shard | `{user_id}/{session_id}.webm` |
| `series` | Pitch and loudness series, user's shard | `{user_id}/{session_id}.series.json` |
| `baselines` | Baseline recording | `{user_id}/{baseline_id}.webm` |
| `avatars` | Profile picture, square WebP | `{user_id}/avatar.webp` (upsert) |

All buckets are private; files reach the browser only as signed URLs valid for `SIGNED_URL_TTL_S` seconds.

### 7.5 Retention

| Step | Rule | Reason |
| --- | --- | --- |
| Compact | After each save, full sessions beyond the newest 10 lose audio and series; the row keeps scores, summary `result`, `script_snapshot`, `mistakes` | Free-plan storage; history needs only the summary |
| Delete | Compact sessions beyond the newest 30 are deleted | At most 10 full + 30 compact rows per user |
| Retry | If file deletion fails the row stays full; the next save retries | No row points to a missing file |
| Insufficient | `insufficient_audio` sessions are deleted after 7 days by pg_cron ([ADR-009](docs/adr/ADR-009.md)) | They carry no score |

A compact row of a 5-minute recording is about 0.7 MB against 1.35 MB for the full `result` alone.

### 7.6 Core and shard projects

```mermaid
flowchart LR
    Repos["Repos"] --> Core[("Core psc-main<br/>Auth, accounts, profiles, baselines, scripts, schedule,<br/>avatars, baselines buckets")]
    Repos -->|accounts.shard_ref| Shards[("Shards psc-shard01..09<br/>sessions, audio, series")]
```

| Rule | Reason |
| --- | --- |
| Core is `SUPABASE_URL`; shards come from `SUPABASE_SHARDS` (JSON: project URL → service key) | Adding a shard is one `.env` entry |
| `accounts` stores the project ref, never a position | Reordering `.env` never points a user at the wrong project |
| A user's sessions, audio and series sit in one shard | Saving, compacting and deleting touch one project |
| A first write places the user in the shard with fewest users; reads never place | Users who never practise take no shard space |
| No shards configured: everything is in the core, `accounts` is still written | Turning shards on later keeps old users where they are |

## 8. Main flows

### 8.1 Save a practice session

```mermaid
sequenceDiagram
    participant UI as Browser
    participant API as /api/evaluate
    participant J as Evaluate job
    participant P as Evaluate Pipeline
    participant R as Repos
    UI->>API: POST audio + script (+ script_id, topic)
    API->>R: get_current_baseline(user)
    alt no baseline and BASELINE_REQUIRED
        API-->>UI: 409 baseline_required
    end
    API->>J: create job
    API-->>UI: 202 job_id
    J->>P: evaluate_session(audio, script, baseline)
    P-->>J: result (schema 2.1)
    J->>R: upload audio + series, create_session (user's shard)
    J->>R: compact beyond 10, delete beyond 30
    alt save failed
        J->>R: delete uploaded files
    end
    UI->>API: GET /api/evaluate/{job_id} (repeated)
    API-->>UI: progress, then result with saved and session_id
```

- A save error never hides the score ([ADR-002](docs/adr/ADR-002.md)).
- The **Evaluating Overlay** shows progress. After 5 s the job continues in the background: the user goes Home and the **Eval Dock** shows the bar, the steps and Cancel. New recordings are locked until the job ends. When it is done, a dialog offers the report.
- While other jobs run, the job waits in the server's line and both show "Waiting · #n in line" ([ADR-021](docs/adr/ADR-021.md)).
- The recording is kept in IndexedDB until the result arrives. After a reload or a closed page, the app offers **Send again** or **Delete it**.

### 8.2 Baseline

1. `POST /api/baseline` analyses the sample; only `ok` is stored.
2. The audio is encoded to Opus and uploaded to `baselines`.
3. `replace_current_baseline` swaps rows in one transaction; on failure the new audio is deleted and the old baseline stays.
4. The old audio is deleted; old sessions keep their result with `baseline_id` null.
5. `POST /api/evaluate` always reads the baseline from the database.
6. The recording is kept in IndexedDB until step 1 answers. A network error, time-out or server error keeps it and the main button of the Baseline Gate or the Baseline Recorder becomes **Try again**; a problem with the audio itself drops it.

### 8.3 History

- `GET /api/sessions/{id}` merges the series back into `result` and adds `audio_url` for full sessions; `media_available` is `false` for compact ones and the Report hides charts that need the series.
- The browser keeps report details in IndexedDB per session; a later open uses them and asks only `GET /api/sessions/{id}/audio` when the signed URL has expired.
- Delete removes files first, row second. In the browser the session leaves the list at once and comes back with a Toast if the server refuses.

### 8.4 Saved scripts

- A script reaches `scripts` only through Save; practising sends the text without saving, and it survives as `sessions.script_snapshot`.
- Deleting a script sets linked `sessions.script_id` to null; reports still open.
- Rename and delete show at once and go through the outbox; a new script and a new text wait for the server, which checks them first.

### 8.5 Log in

The **Busy Overlay** covers the password check. A correct password cross-fades into the **App Loader**, which waits only for the profile, the first history page and the fonts; the baseline, the saved script list and the later history pages load in the background behind skeletons. A page reload calls `POST /api/auth/refresh` with the cookie under the App Loader; with an IndexedDB cache for that user, Home is drawn from it at once and every part loads again in the background. Without a valid cookie the Landing page shows. The Baseline Gate opens once the baseline has loaded. A reminder link (`/?checkin=<event id>@<day>`) is kept through Log in and the Baseline Gate, then opens that day in Schedule.

### 8.6 Background writes

```mermaid
sequenceDiagram
    participant UI as Screen
    participant O as Outbox (IndexedDB)
    participant Q as Write queue (4)
    participant API as Write route
    UI->>UI: show the change at once
    UI->>O: write + Idempotency-Key (+ If-Match)
    O->>Q: send
    Q->>API: request
    alt 2xx
        API-->>O: answer, the write leaves the outbox
    else network error, 5xx, 429, request_in_progress
        O->>O: wait 1, 2, 4 ... 30 s, send again with the same key
    else 409 version_conflict
        API-->>UI: latest row, Keep mine or Keep the other one
    else other 4xx
        API-->>UI: undo the change, Toast
    end
```

After a reload the outbox sends what is left. Log out drops unsent writes ([ADR-020](docs/adr/ADR-020.md)).

### 8.7 Report a problem

The Feedback Form (end of the Guide) and the Report Modal (opened by a Report Flag) share `modals/feedback_form.js`. A report goes to `POST /api/feedback`; the server posts it to the team's Discord channel through an Incoming Webhook (ADR-022). Nothing is stored in the database, and the webhook URL (`FEEDBACK_DISCORD_WEBHOOK_URL`) never reaches the browser.

```mermaid
sequenceDiagram
    participant F as Feedback Form
    participant R as feedback.js
    participant A as POST /api/feedback
    participant D as Discord webhook
    F->>R: buildReport(message, screen, where, ticked items)
    alt empty or too long
        R-->>F: error under the text box
    end
    F->>R: canSend(user_id) (localStorage, quick answer only)
    alt sends_per_hour or send_cooldown_s reached
        R-->>F: rate_limited, seconds left
    end
    F->>F: lock Send, spinner (no overlay)
    R->>A: report + Idempotency-Key, send_timeout_ms
    A->>A: validate (422), limits in auth_rate_limits (429)
    A->>D: one embed, allowed_mentions none, ?wait=true, delivery_timeout_s
    alt Discord 2xx
        A-->>F: 200, Toast, the send time is kept in localStorage
    else Discord error or timeout
        A-->>F: 503 / 504, Try again, the text stays
    end
```

| Part | Value |
| --- | --- |
| Request | `{ message, context: { screen, where?, app_version, lang, ua, sent_at }, session_id?, script_title? }`; `where` is the "Sent with" text, the optional fields only when the user ticked them. No email, audio, token or script text; `email` is refused (422) |
| Answers | 200 `{ ok: true }` (dev without webhook: `delivered: false`), 422 `validation_failed` with `fields`, 429 `rate_limited` with `retry_after_s`, 503 `feedback_unavailable` / `feedback_unconfigured`, 504 `feedback_timeout` |
| Limits | Server: `feedback_cooldown` and `feedback_hour` per hashed user, `feedback_global` for the app (`hit_rate_limit`, fail open). Every accepted request counts, even when Discord fails. The client checks the same per-user limits first, counting only sends that worked |
| Retry | One `Idempotency-Key` per report, kept on Try again while the text and ticks are the same (ADR-020), so Discord gets one message |
| Discord message | Embed "Bug report": message, Where, Screen, App version, Lang, User agent, Sent at (client), Received at (server), User ref (12 hex of SHA-256 of `user_id`), Session ID and Script title when ticked. User text is escaped for Markdown, links are wrapped in `<…>`; values are cut to Discord's limits |
| Logs | Status code and Discord `code` only; never the report or the webhook URL (httpx request lines with the webhook are filtered out) |

### 8.8 Help Assistant

The Help Bubble opens the Help Panel on every screen after log in. A message goes to `POST /api/help/chat` and passes five steps; only step 4 spends LLM tokens ([ADR-024](docs/adr/ADR-024.md)).

```mermaid
flowchart TD
    U["Help Composer"] -->|POST /api/help/chat| C1{"1. Length, messages_per_minute"}
    C1 -->|no| E["422 / 429"]
    C1 -->|yes| C2{"2. Best Help KB match >= min_score<br/>(MiniLM, in memory)"}
    C2 -->|no| OOS["Out Of Scope Reply"]
    C2 -->|yes| C3{"3. Messages left today<br/>(hit_rate_limit, local day)"}
    C3 -->|no| FB["Quota line + Fallback Answer<br/>(best entry's ready answer, Nav Chips)"]
    C3 -->|yes| L["4. Groq help_model:<br/>rules, top entries, user's sessions if needed, last messages"]
    L -->|error, timeout| FB2["Fallback Answer, no quota used"]
    L --> C5{"5. Reply check<br/>(JSON, out_of_scope, banned words, keys)"}
    C5 -->|off topic| OOS
    C5 -->|unusable| FB2
    C5 -->|ok| OK["reply + Nav Chips + quota_left"]
```

| Part | Rule |
| --- | --- |
| Help KB | `docs/help_kb/*.md`: frontmatter `id`, `questions`, `actions`, `screens`, optional `context` (`latest_sessions`, `weekly_report`); the body is the ready answer, button names as `{{t:group.key}}`. Embedded once per process at start-up |
| Answers | 200 `{ kind, reply, actions, quota_left, notice? }`; `kind` is `answer`, `fallback`, `quota` or `out_of_scope`. 422 `message_empty` / `message_too_long` / `validation_failed`, 429 `rate_limited` with `retry_after_s`, 503 `help_unavailable` (Help KB cannot be searched) |
| Nav Chips | Ids of `ALLOWED_ACTIONS` (`actions.py`), the same ids as `HELP_ACTIONS` (`help_actions.js`); the LLM never sends a URL |
| Keeping it right | A PR that changes the UI updates `docs/help_kb` and, for a new screen or popup, both action lists. `tests/help/` checks ids, glossary names, i18n keys and that every main screen and popup has an entry |

### 8.9 Weekly, Monthly and Overview Report

pg_cron calls `POST /internal/weekly-reports/run` every ten minutes on Monday and Tuesday; each run builds the reports of at most `batch_size` users ([ADR-023](docs/adr/ADR-023.md)). A second job (`0019`) calls `POST /internal/monthly-reports/run` every ten minutes from day 28 to day 2: a user whose local month has ended gets a Monthly Report (when the month has a session) and an Overview Report (when there is a session newer than the last one), with the same stats, narrative and plan code ([ADR-025](docs/adr/ADR-025.md)).

```mermaid
flowchart TD
    Cron["pg_cron 0017<br/>Mon, Tue every 10 min"] -->|X-Cron-Secret| Run["/internal/weekly-reports/run"]
    Run --> Cand["weekly_report_candidates()<br/>last full local week without a row"]
    Cand --> Read["Scored sessions before the week's end<br/>(user's shard)"]
    Read --> Pick{"Sessions last week >= 3?"}
    Pick -->|yes| LW["basis last_week"]
    Pick -->|"no, some before"| RS["basis recent_sessions<br/>newest 7"]
    Pick -->|none| None["basis none row<br/>(never shown)"]
    LW & RS --> Stats["stats.py: averages, change, best, weakest,<br/>missed words, WPM, Schedule done/missed, practice ids"]
    Stats --> LLM["narrative.py: Cerebras text<br/>checked (numbers, ids, words, length)"]
    LLM -->|"refused, error"| Rule["rule-based text"]
    LLM & Rule --> Plan["plan.py: next week's sessions"]
    Plan --> Store["insert once per (user, week)<br/>delete weeks over keep_weeks"]
    Store -->|email_weekly_report on| Mail["Weekly Report Email<br/>/?weekly=Monday"]
```

| Part | Rule |
| --- | --- |
| Report Card | Home › Your progress; the dropdown `#reportKind` picks Last week, Last month or All time, each loaded after log in (`GET /api/weekly-reports/latest`, `/api/monthly-reports/latest`, `/api/overview-report`; Local Cache part `weekly` for the weekly one). It shows the period, the average with its change, the summary with its numbers marked, the Trend Chart (`stats.trend`, overall score by day; PC buttons switch it to one part) next to Score Bars (columns A / F / C / M), Went well, Needs work, Practice next as keys from `stats` (`practiceKeys`, same rules as `practice_keys` in `stats.py`; no buttons) and Recommend Plan; **Add to Schedule** posts the plan's sessions still ahead to `POST /api/schedule/events` in the plan's time zone. Without a report: one line and a Practice button |
| History | The History Picker dropdown shows Evaluate report (the sessions table), Weekly report or Monthly report (past reports, paged with `?before=`). A report opens inside the History panel (slides in from the right, `#histBack` returns). **Delete all** and each row's Delete act on what is shown; deleting a report (`DELETE /api/weekly-reports[/{week}]`, `/api/monthly-reports[/{month}]`) keeps its row with basis `none`, so the job never builds it again. A report email link opens its report there |
| Report emails | Weekly and Monthly Report Email share `docs/email_templates/weekly_report.*` (the Report Card order without the Trend Chart: average, summary, Score Bars as an HTML table, Went well, Needs work, Practice next chips | Recommended plan); both need the Report Email Switch (`preferences.email_weekly_report`); the Overview Report is never emailed |
| Ask Assistant Link | In the Report Modal (signed in only, not from the Help Panel): the note and the question depend on where the Report Flag was pressed (`ASK_TOPICS` in `feedback_form.js`, texts `feedback.ask.<key>`); it closes the modal and opens the Help Panel with that question typed in, not sent |
| Time zone | The browser sends `preferences.timezone` after log in when it differs from the stored one |
| Text check | Exactly the keys and practice ids, no number outside the data, no banned word, `max_output_chars`; otherwise the rule-based text (`source = 'rule'`) |
| Email | Only from the run that stored the row, only when `email_weekly_report` is true; `emailed_at` set after sending; a failed send is not retried |

## 9. Security and browser state

| Layer | Mechanism |
| --- | --- |
| Identity | `get_current_user` verifies the Bearer token; access token only in page memory, refresh token only in the HttpOnly cookie |
| CSRF | Refresh cookie `SameSite=Strict`, path `/api/auth`; `/refresh` and `/logout` refuse a foreign `Origin`; other routes need the Bearer header |
| Browser | Content-Security-Policy on HTML (own scripts, Google Fonts, media from `*.supabase.co`, no framing); `nosniff`, `Referrer-Policy: same-origin` |
| Abuse | Account attempts, script generation, Schedule writes, feedback reports and Help Assistant messages counted per hashed email or user in `auth_rate_limits` (feedback also app-wide, ADR-022); Word Coach retries and script checks limited in memory; one evaluate job and one script job per user; gibberish and category guards before any LLM call |
| Consent | Sign up requires recording consent; recording routes return 403 while it is off; past reports stay readable |
| Application | The service key bypasses RLS, so every query filters by `user_id` in code |
| Database | Owner-only RLS on core tables; `accounts` and shard tables have RLS with no policy; functions for `service_role` only |
| Storage | Private buckets, each user limited to `{user_id}/` |
| Uploads | Avatars checked by content, size and pixels, re-encoded to WebP; audio size capped before reading |
| Prompt injection | Blocklist and delimiter wrapping of document text (4.1); Help Assistant: Help KB scope gate before the LLM and reply check after it (ADR-024) |
| Internal jobs | `/internal/schedule/reminders/run` and `/internal/weekly-reports/run` need `X-Cron-Secret` equal to `SCHEDULE_CRON_SECRET` (compared in constant time) |
| Secrets | Keys only in `.env` (git-ignored); logs name keys by position, never by value |

Browser storage:

| Store | Key | Content | Cleared |
| --- | --- | --- | --- |
| Memory (`S.auth`) | – | Access token | Page close, log out |
| HttpOnly cookie | `psa_refresh` | Refresh token, `refresh_cookie_days` | Log out, password reset, account deletion, refused refresh |
| `localStorage` | `psa.chat.<user_id>` | Latest Script Studio chat (data, not HTML) | Log out, account deletion |
| `localStorage` | `psc.followWpm.<user_id>` | Follow-along speed not yet saved | After a successful save |
| `localStorage` | `psa.mic.<user_id>` | Chosen microphone | Choosing the default again |
| `localStorage` | `psa.chatSession.<user_id>` | Script Studio session state (topic, step) | New chat, log out, account deletion |
| `localStorage` | `psa.schedule.view.v1.<user_id>` | Month or Week view | Log out, account deletion |
| `localStorage` | `psa.schedule.ai.v1.<user_id>` | AI script generated at check-in, per session | Session done, window closed, log out, account deletion |
| `localStorage` | `psa.feedback.sent.<user_id>` | Send times of feedback reports in the last hour | Older than one hour |
| `localStorage` | `psa.recFloat.v1`, `psa.evDock.v1` | Phones: where Rec Float and the Eval Dock were last dragged (share of the screen) | Never (position only) |
| `localStorage` | `psa.helpBubble.v1.<user_id>` | Where the Help Bubble was last dragged (share of the screen) | Never (position only) |
| Memory | – | Help Assistant chat (never stored) | Page close, New chat, another user logs in |
| `sessionStorage` | `psa.schedule.deeplink` | Reminder link waiting for log in | Once the day opens |
| `sessionStorage` | `psa.weekly.deeplink` | Weekly Report Email link waiting for log in | Once the report opens |
| `localStorage` | `psa.weekly.added.v1.<user_id>` | Weeks whose plan was added to Schedule (hides Add to Schedule) | Newest `keep_weeks` kept |
| IndexedDB `psa-cache` | `<user_id>:profile`, `:sessions`, `:baseline`, `:scripts`, `:weekly` | Home data drawn on a reload | Replaced by each load; log out, account deletion |
| IndexedDB `psa-cache` | `<user_id>:detail:<session_id>` | Report details, audio URL with its expiry | Session deleted; log out, account deletion |
| IndexedDB `psa-cache` | `<user_id>:outbox:<key>` | Writes not yet answered | Final answer; log out, account deletion |
| IndexedDB `psa-cache` | `<user_id>:recording:evaluate`, `:recording:baseline` | Recording not yet uploaded (Blob) | Result received, Delete it, log out, account deletion |

Per-user keys keep two accounts on one browser apart; every `localStorage` access is in `try/catch`. IndexedDB records carry `CACHE_SCHEMA_VERSION`; without IndexedDB (private mode) the app loads from the network.

## 10. Configuration

`.env` holds secrets and per-environment values (`src/app/config.py`). `app_constants.toml` holds every tunable number with one comment each; its `[web]` section reaches the browser through `GET /api/config`, and `state.js` keeps a fallback for each key. Restart the server after a change.

| Variable | Default | Meaning |
| --- | --- | --- |
| `GROQ_API_KEYS`, `DEEPGRAM_API_KEYS`, `GLADIA_API_KEYS` | required | One or more comma-separated keys per provider |
| `GROQ_LLM_MODEL`, `GROQ_LLM_FALLBACK_MODEL_1`, `_2` | see `.env.example` | Groq model chain (4.2) |
| `CEREBRAS_API_KEYS`, `CEREBRAS_MODEL`, `CEREBRAS_FALLBACK_MODEL_1` | empty | Coach note; empty gives the rule-based note |
| `GROQ_COMPACTION_MODEL` | `openai/gpt-oss-20b` | Chat context compaction and the category guard's gray cases |
| `HELP_MODEL` | `[help] help_model` (`openai/gpt-oss-20b`) | Groq model of the Help Assistant (ADR-024) |
| `WEEKLY_MODEL` | `[weekly_report] weekly_model` (empty: `CEREBRAS_MODEL`) | Cerebras model of the Weekly Report text (ADR-023) |
| `OLLAMA_HOST`, `OLLAMA_API_KEY`, `GUARD_MODEL` | empty, `llama-guard3:8b` | Moderation layer 2 |
| `OPENAI_API_KEYS`, `OPENAI_API_MODERATION_MODEL` | empty, `omni-moderation-latest` | Script check (ADR-018); empty uses Llama Guard, then only the basic check |
| `SCHEDULE_CRON_SECRET` | empty | Secret of the reminder and Weekly Report jobs; empty answers 503 |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | empty, `587` | App SMTP for reminder emails; port 465 is TLS, any other needs STARTTLS; empty host in dev only logs |
| `APP_URL` | empty | Origin of the email links when `app_constants.toml` `[email] app_url` is empty (local tests); both empty: no link |
| `FEEDBACK_DISCORD_WEBHOOK_URL` | empty | Discord webhook for Report a problem (ADR-022), secret; must start with `https://discord.com/api/webhooks/`. Empty in dev: reports are logged by length only; empty otherwise answers 503 |
| `APP_ENV` | `dev` | `dev` allows in-memory repos and accounts |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | empty | Core project, URL without `/rest/v1/`; empty in dev = memory |
| `SUPABASE_SHARDS` | empty | JSON object shard URL → service key (7.6) |
| `AUDIO_BUCKET`, `SERIES_BUCKET`, `BASELINES_BUCKET`, `AVATARS_BUCKET` | `audio`, `series`, `baselines`, `avatars` | Bucket names |
| `RETENTION_FULL_SESSIONS`, `MAX_COMPACT_SESSIONS` | `10`, `30` | Retention (7.5) |
| `SIGNED_URL_TTL_S` | `600` | Signed URL lifetime |
| `BASELINE_REQUIRED` | `true` | Refuse evaluation without a baseline |
| `AUTH_COOKIE_SECURE` | `true` | `Secure` flag of the refresh cookie (accepted on `http://localhost`) |
| `DEV_USER_ID`, `DEV2_USER_ID` | empty | Test users for integration tests only |

Key pool (`key_pool.py`): HTTP 429/402 locks a key for `exhausted_cooldown_s` (600 s); 401/403 skips it until restart; then the next key or provider is tried.

`app_constants.toml` sections: `[storage]`, `[audio]`, `[script]`, `[api_keys]`, `[web]` (includes `max_parallel_writes`), `[server]` (`threadpool_tokens`), `[auth]`, `[schedule]`, `[retry]`, `[coach]`, `[evaluate_job]`, `[retention]`, `[script_validation]`, `[script_limits]`, `[script_guard]`, `[feedback]` (feedback report length and limits; `delivery_timeout_s` and `global_per_minute` stay on the server, the rest also reach the browser), `[help]` (Help Assistant model, quota, scope score, reply check and fixed answers; only the message limits reach the browser), `[weekly_report]` (Weekly Report sessions, plan, job batch, text check; the counts the Report Card shows reach the browser), `[monthly_report]` (Monthly Report job batch, months kept, page size), `[email]` (`app_url`: the deployed address the email buttons open).

## 11. Operations

### 11.1 Migrations

Run by hand in the Supabase SQL Editor. Each file starts with `Run:`, `Where:`, `Applied:` and `Effect:` lines. Merged migrations are never edited (except `Applied:`); a change is a new file. Deploy a backend only after its migrations have run.

**Every project needs the `pg_cron` extension** (Database → Extensions). The core also needs `pg_net` and two Vault secrets for the reminder job: `schedule_app_url` (app origin, no trailing slash) and `schedule_cron_secret` (same as `SCHEDULE_CRON_SECRET`).

Core project, in this order:

| Order | File | Run | Creates |
| --- | --- | --- | --- |
| 1 | `0001_init.sql` | once | Tables, indexes, RLS, grants |
| 2 | `0002_storage.sql` | once | Buckets `audio`, `series`, `baselines` and policies |
| 3 | `0003_profile_avatar_preferences.sql` | any time | `avatar_path`, `preferences`, bucket `avatars`, `merge_profile_preferences` |
| – | `0004_replace_baseline_fn.sql` | skip on a new core | Older `replace_current_baseline`, replaced by `0008` |
| 4 | `0006_scripts_title_body_only.sql` | once | `scripts` keeps title and body; unique per user |
| 5 | `0007_drop_profile_topics.sql` | any time | Drops `profiles.topics` |
| 6 | `0008_replace_baseline_delete_old.sql` | any time | Current `replace_current_baseline` |
| 7 | `0005_purge_insufficient_sessions.sql` | required | pg_cron: delete `insufficient_audio` after 7 days |
| 8 | `0009_purge_unconfirmed_accounts.sql` | required | pg_cron: delete unconfirmed accounts |
| 9 | `0010_accounts.sql` | any time | `accounts`; existing users get `core` |
| 10 | `0011_auth_rate_limits.sql` | required | `auth_rate_limits`, `hit_rate_limit`, hourly cleanup |
| 11 | `0012_schedule.sql` | required | `schedule_events`, `schedule_checkins`, `schedule_reminders`, `split_schedule_event` |
| 12 | `0013_schedule_reminder_cron.sql` | required, after the reminder endpoint is deployed | pg_cron job that calls the reminder endpoint every five minutes through `pg_net` |
| 13 | `0014_split_keeps_reminders.sql` | required | `split_schedule_event` keeps reminder claims |
| 14 | `0015_idempotency_and_versions.sql` | required, before a client that sends `Idempotency-Key` | `idempotency_keys`, hourly cleanup, `version` and its trigger on `profiles`, `scripts`, `schedule_events` |
| 15 | `0016_weekly_reports.sql` | required, before the weekly report routes are used | `weekly_reports`, `weekly_report_candidates` |
| 16 | `0017_weekly_report_cron.sql` | required, after the weekly report endpoint is deployed | pg_cron job that calls the Weekly Report endpoint every ten minutes on Monday and Tuesday, same Vault secrets as `0013` |
| 17 | `0018_period_reports.sql` | required, before the monthly report routes are used | `period_reports`, `monthly_report_candidates` |
| 18 | `0019_monthly_report_cron.sql` | required, after the monthly report endpoint is deployed | pg_cron job that calls the Monthly Report endpoint every ten minutes from day 28 to day 2, same Vault secrets as `0013` |

Shard project, in this order: `migration_shard/0001_sessions.sql` (once), `migration_shard/0002_purge_insufficient_sessions.sql` (required), `migration_shard/0003_session_category.sql`, and `migration_shard/0004_session_script_kind.sql`. The last two are required for category and script-kind matching. Then add the shard to `SUPABASE_SHARDS` and restart. Never run core migrations on a shard or the reverse.

Checks: `select jobname, schedule from cron.job;`, `select * from cron.job_run_details order by start_time desc limit 20;` and `uv run pytest -m integration tests/db/test_shards_live.py`.

### 11.2 Test users

On the core project: create two users (Authentication → Users), put their UUIDs in `DEV_USER_ID` and `DEV2_USER_ID`, create a `profiles` row for each, and record a baseline for the first.

### 11.3 Email

Without Supabase no email is sent and the code is logged. With Supabase, real users need a custom SMTP server (the built-in one sends about 2 emails per hour, only to organisation members):

1. Create an SMTP account (for example Resend or Brevo) and verify the sender.
2. Project Settings → Authentication → SMTP Settings: enable custom SMTP and fill in the provider's values.
3. Authentication → Rate Limits: raise the email limit to what the provider allows.
4. Paste the templates from [`docs/email_templates`](docs/email_templates/README.md) (Confirm signup, Reset password).
5. Authentication → Providers → Email: OTP length 6, expiry 3600 s.

The SMTP password stays in the Supabase dashboard only.

Schedule reminder emails and the Weekly Report Email do not go through Supabase Auth: the app sends them itself with `SMTP_*` and `APP_URL` (`src/app/schedule/mailer.py`, templates `docs/email_templates/practice_reminder.*` and `weekly_report.*`).

### 11.4 Feedback webhook

Report a problem posts to a Discord channel (ADR-022):

1. In Discord: Server Settings → Integrations → Webhooks → New Webhook, pick the channel (a test channel first), Copy Webhook URL.
2. Put it in `.env` as `FEEDBACK_DISCORD_WEBHOOK_URL` and restart the server. Never commit it or paste it in an issue.
3. Send a report from the Guide and check that the message arrives.

A leaked URL lets anyone post to the channel: delete the webhook in Discord and create a new one.

### 11.5 Testing on a phone

`http://<PC IP>:8000` does not work on a phone (the microphone needs HTTPS or `localhost`, and the refresh cookie is `Secure`), so open the local server through a Cloudflare quick tunnel:

1. Install once: `winget install --id Cloudflare.cloudflared`.
2. Start the server: `uv run uvicorn src.app.main:app --reload --port 8000`.
3. In another terminal: `cloudflared tunnel --url http://localhost:8000`.
4. Open the printed `https://<random>.trycloudflare.com` link on the phone.

Anyone with the link can open the app while the tunnel runs: share it only within the team and stop it (Ctrl+C) after testing.

## 12. Testing

| Command | Covers |
| --- | --- |
| `uv run pytest` | Unit tests with in-memory repos and dependency overrides; no network or keys |
| `uv run pytest -m integration` | Real Supabase: repositories, SQL functions, buckets, shards |
| `node --test tests/web/<file>.test.js` | Browser helpers: `evaluate_client`, `evaluate_job`, `otp_utils`, `coach_mode`, `script_duplicate`, `script_check`, `mic_device`, `signup_form`, `reset_form`, `script_studio_state`, and the Schedule modules (`schedule_model`, `schedule_store`, `schedule_view`, `schedule_checkin`, `schedule_script`, `schedule_rules_parity`, `schedule_api`, `schedule_data`, `schedule_link`), and `local_cache`, `write_queue`, `outbox`, `feedback`, `feedback_delivery`, `report_model` (also `report_link`), `reload_place` |
| `uv run ruff check .` | Lint and import order |

CI (`.github/workflows/ci.yml`) runs `uv sync --locked`, Ruff, pytest and the node tests on every PR.

## 13. Decision records

| ADR | Title |
| --- | --- |
| [ADR-001](docs/adr/ADR-001.md) | Data model for profiles, baselines, scripts and practice sessions |
| [ADR-002](docs/adr/ADR-002.md) | Save status in the `/api/evaluate` response |
| [ADR-003](docs/adr/ADR-003.md) | Scoring rubric: formulas, thresholds, flags |
| [ADR-004](docs/adr/ADR-004.md) | `EvaluationResult` v2 JSON contract |
| [ADR-005](docs/adr/ADR-005.md) | Phonetic similarity, homophones and near-miss |
| [ADR-006](docs/adr/ADR-006.md) | Moderation layer 2 (Llama Guard via Ollama) |
| [ADR-007](docs/adr/ADR-007.md) | Async evaluate job with progress |
| [ADR-008](docs/adr/ADR-008.md) | LLM coach note (Cerebras, rule-based fallback) |
| [ADR-009](docs/adr/ADR-009.md) | Retention of `insufficient_audio` sessions |
| [ADR-010](docs/adr/ADR-010.md) | Email code on sign up |
| [ADR-011](docs/adr/ADR-011.md) | Re-auth for password change and deletion, purge of unconfirmed accounts, microphone choice |
| [ADR-012](docs/adr/ADR-012.md) | Core and shard projects |
| [ADR-013](docs/adr/ADR-013.md) | Required consent, password reset by code, HttpOnly refresh cookie, rate limits in Postgres |
| [ADR-014](docs/adr/ADR-014.md) | Pre-generation Groq Q&A, bounded chat context, compaction, input guards, step and ETA telemetry |
| [ADR-015](docs/adr/ADR-015.md) | Anti-spam limits for script generation and Regenerate |
| [ADR-016](docs/adr/ADR-016.md) | Real Schedule on the core project, server-side check-in and done, one reminder email per session |
| [ADR-017](docs/adr/ADR-017.md) | Gibberish guard, category guard and Generate at Turn 1 |
| [ADR-018](docs/adr/ADR-018.md) | Script check on Use this script |
| [ADR-020](docs/adr/ADR-020.md) | Client cache and write outbox |
| [ADR-021](docs/adr/ADR-021.md) | Evaluate queue and thread limit |
| [ADR-022](docs/adr/ADR-022.md) | Report a problem goes to Discord through the server |
| [ADR-023](docs/adr/ADR-023.md) | Weekly Report built once a week by a cron job, numbers by code and words by an LLM |
| [ADR-024](docs/adr/ADR-024.md) | Help Assistant answers from the Help KB, behind code gates |
| [ADR-025](docs/adr/ADR-025.md) | Monthly and Overview Report built by a second cron job with the Weekly Report code |

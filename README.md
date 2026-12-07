# Voxora - Speaking Assistant

![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-3FCF8E?logo=supabase&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)
![Groq](https://img.shields.io/badge/Groq-LLM-F55036)
![Deepgram](https://img.shields.io/badge/Deepgram-STT-13EF93)
![FFmpeg](https://img.shields.io/badge/FFmpeg-007808?logo=ffmpeg&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ES_modules-F7DF1E?logo=javascript&logoColor=black)
![uv](https://img.shields.io/badge/uv-DE5FE9?logo=uv&logoColor=white)
![Ruff](https://img.shields.io/badge/Ruff-D7FF64?logo=ruff&logoColor=black)
![pytest](https://img.shields.io/badge/pytest-0A9EDC?logo=pytest&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/CI-GitHub_Actions-2088FF?logo=githubactions&logoColor=white)

An AI coach for English learners: turn your own material into a presentation script, read it aloud, and get measurable feedback on accuracy, fluency, pronunciation and meaning.

## Table of Contents

- [Features](#features)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
- [Usage](#usage)
- [Development](#development)
- [Documentation](#documentation)
- [Team](#team)

## Features

| Feature | What you can do |
| --- | --- |
| **Script Studio** | Pick a template topic or describe your event, optionally attach a PDF, Markdown or text file, and get an English MC script. A short chat asks only for what is still missing. |
| **Practice** | Read a saved script, your own text or a sample. Record (pause and resume allowed) or upload audio. The current sentence is highlighted at your reading speed. |
| **Report** | Scores for accuracy, fluency, pronunciation and meaning, every marked word, pace and pause charts, and a short coach note. |
| **Word Coach** | Retry the words you missed, one at a time. |
| **Baseline** | Read 30 seconds once. Your pauses, pitch and loudness become the personal reference for every report. |
| **History** | Review past sessions. The newest 10 keep their audio and charts. View charts opens your score, minutes, pace, pitch and clarity over time. |
| **Weekly Report** | Every Monday a short report of last week on Home: average score and change, what went well, what needs work, what to practise next, and a plan you can add to Schedule. Optional weekly email. |
| **Saved Scripts** | Keep up to 10 named scripts and edit them. |
| **Schedule** | Plan practice sessions on a month or week calendar, one-off or repeating. Check in when a session opens, get one reminder email before it, and see today's sessions and your weekly streak on Home. |
| **Account & Profile** | Sign up with email code, reset a forgotten password, set display name, accent, avatar, microphone and reading speed. |
| **Fast and safe saving** | The app opens on the first screen while the rest loads, and a reload draws Home from your browser at once. Saves, renames and deletes show at once and keep trying in the background, recordings are kept until they reach the server, and an edit made elsewhere is never overwritten without asking. |
| **Guide** | A walkthrough of every part of the app, one slide carousel per screen, and how each score is counted. |
| **Report a problem** | Send a message to the team from the end of the Guide or from the flag on any screen or window. |
| **Help Assistant** | Ask how to use the app from the round logo button on any screen: short answers from the app's own help pages, buttons that open the right screen, 30 messages a day. |

## Tech Stack

| Area | Tools |
| --- | --- |
| Backend | Python 3.12, FastAPI, Uvicorn |
| Script generation | Groq (LLM), PyMuPDF4LLM, sentence-transformers (`all-MiniLM-L6-v2`) |
| Content safety | Rule-based blocklist, OpenAI Moderation, optional Llama Guard 3 via Ollama |
| Speech | Deepgram, Gladia (fallback), FFmpeg, Silero VAD, Parselmouth, jiwer, CMUdict |
| Coach note | Cerebras (LLM), rule-based fallback |
| Help Assistant | Groq (LLM), sentence-transformers search over `docs/help_kb` |
| Data | Supabase (PostgreSQL, Storage, Auth, pg_cron, pg_net) |
| Email | Supabase Auth (sign-up and reset codes), SMTP (Schedule reminders) |
| Frontend | HTML, CSS, JavaScript ES modules, no build step |
| Tooling | uv, Ruff, pytest, Node test runner, GitHub Actions |

## Getting Started

The app runs as one server that also serves the web UI, so using it means starting that server.

### Prerequisites

- Python 3.12 and [uv](https://docs.astral.sh/uv/)
- [FFmpeg](https://ffmpeg.org/) on your `PATH`
- API keys for [Groq](https://console.groq.com/), [Deepgram](https://deepgram.com/) and [Gladia](https://www.gladia.io/)
- Optional: a [Supabase](https://supabase.com/) project. Without it the app keeps everything in memory, which is enough to try it.

### Install and run

```bash
git clone https://github.com/cbaolee/25c11-ct-team08-public-speaking-assistant.git
cd 25c11-ct-team08-public-speaking-assistant
uv sync
cp .env.example .env        # then fill in the keys below
uv run uvicorn src.app.main:app --reload --port 8000
```

Open <http://localhost:8000>. Browsers allow the microphone only on `localhost` or HTTPS. To test on a phone, see [architecture.md › Testing on a phone](architecture.md#115-testing-on-a-phone).

### Minimum `.env`

| Variable | Value |
| --- | --- |
| `GROQ_API_KEYS` | One or more Groq keys, comma separated |
| `DEEPGRAM_API_KEYS` | One or more Deepgram keys |
| `GLADIA_API_KEYS` | One or more Gladia keys |
| `APP_ENV` | `dev` |

Leave `SUPABASE_URL` empty to use in-memory storage (data is lost on restart; the email code is printed in the server log). Every other variable, the Supabase setup and the email setup are in [architecture.md › Configuration](architecture.md#10-configuration) and [› Operations](architecture.md#11-operations).

Optional, for **Report a problem**: `FEEDBACK_DISCORD_WEBHOOK_URL`, the team channel's Discord webhook (Discord → Server Settings → Integrations → Webhooks → New Webhook → choose the channel → Copy Webhook URL). The server posts each report there (ADR-022). Left empty in `dev`, reports are not sent; it is required when `APP_ENV` is not `dev`. The URL is a secret.

Never commit `.env`.

## Usage

1. **Sign up** with email and password, choose your accent, agree to recording, enter the 6-digit code.
2. **Record your baseline**: 30 seconds of normal reading, once.
3. **Script Studio**: choose a topic or describe your event, attach a PDF, Markdown or text file if you have one, save the script.
4. **Practice**: choose the script and record.
5. **Report**: read your scores and marked words; open **Word Coach** to retry missed words.
6. **History**: come back to any past session.
7. **Schedule**: add a practice session on the calendar, then **Check in** when it opens to practise it.
8. **Help**: press the round logo button to ask how to use any part of the app.

Scoring needs Internet access (speech-to-text and LLM providers).

## Development

```bash
uv run pytest                    # unit tests, no network or keys
uv run pytest -m integration     # real Supabase tests (needs a configured project)
uv run ruff check .              # lint
node --test tests/web/evaluate_client.test.js   # UI helper tests, name each file (CI lists them all)
```

Code layout, data model and design decisions: [architecture.md](architecture.md).

## Documentation

| Document | Content |
| --- | --- |
| [Architecture](architecture.md) | Parts, pipelines, data, security, configuration, operations |
| [Decision records](docs/adr/) | ADR-001 … ADR-024 (ADR-019 and ADR-023 are reserved) |
| [Technical challenge analysis](docs/challenge_analysis.md) | The three technical challenges and how they are solved |
| [Naming conventions](docs/conventions/naming_conventions.md) | Code, branch, commit and PR names |
| [Naming glossary](docs/conventions/naming_glossary.md) | Names of UI parts |
| [AI use log conventions](docs/conventions/ai_use_log_conventions.md) | Declare any AI used in the PR and log it in `docs/ai_use_log/` |
| [Use cases and non-goals](docs/use_case.md) | Use case diagram and what the app does not do |
| [Email templates](docs/email_templates/README.md) | Sign-up code, reset code and Schedule reminder emails |

## Team

| Name | GitHub | Role |
| --- | --- | --- |
| Lê Chí Bảo | [cbaolee](https://github.com/cbaolee) | |
| Hoàng Gia Đạt | [hgdat2534](https://github.com/hgdat2534) | |
| Trịnh Trần Hương Mai | [TrinhBaoNgoc](https://github.com/TrinhBaoNgoc) | |
| Nguyễn Quốc Tuấn | [SilvQT](https://github.com/SilvQT) | |
| Cao Thanh Kim Hoa | [paikabluu](https://github.com/paikabluu) | |
| Thái Mạc Tường Vi | [tuongvii2327](https://github.com/tuongvii2327) | |

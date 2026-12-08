# Use Cases and Non-goals

## Use case diagram

- **System:** Voxora
- **Primary actor:** Learner
- **Secondary actors:** LLM (Groq for scripts, Cerebras for the coach note), Moderation service (Llama Guard), Speech-to-text (Deepgram, Gladia), Email service, Team chat (Discord, receives problem reports)

```mermaid
flowchart LR
    learner(["👤 Learner"])

    subgraph sys["Voxora"]
        prepare([Prepare a speech to practise])
        practise([Practise a speech and see how well it went])
        fix([Fix a word or sentence said wrong])
        progress([Track progress over time])
        habit([Keep a regular practice habit])
        doc([Extract content from a Markdown or text file])
        moderate([Check the request for safety])
        generate([Generate a script with AI])
        check([Check the script for safety])
        baseline([Record a baseline voice])
        score([Score the speech])
        note([Write the coach note])
        save([Save the session to history])
        checkin([Check in to a scheduled session])
        remind([Send a reminder email])
        report([Report a problem])
    end

    llm(["👤 LLM"])
    guard(["👤 Moderation service"])
    stt(["👤 Speech-to-text"])
    mail(["👤 Email service"])
    team(["👤 Team chat (Discord)"])

    learner --- prepare
    learner --- practise
    learner --- progress
    learner --- habit
    learner --- report

    prepare <-.-|"«extend»"| doc
    prepare -.->|"«include»"| moderate
    prepare -.->|"«include»"| generate
    practise -.->|"«include»"| check
    practise -.->|"«include»"| baseline
    practise -.->|"«include»"| score
    practise -.->|"«include»"| note
    practise -.->|"«include»"| save
    practise <-.-|"«extend»"| fix
    habit -.->|"«include»"| checkin
    habit -.->|"«include»"| remind
    checkin -.->|"«include»"| practise

    generate --- llm
    note --- llm
    check --- guard
    score --- stt
    remind --- mail
    report --- team
```

| Use case | Main flow |
| --- | --- |
| **Prepare a speech to practise** | Choose a topic and length → chat with the assistant → generate the script → edit it in the chat → save it to Saved Scripts |
| **Practise a speech and see how well it went** | Choose a script → the script is checked for safety → record or upload audio → Evaluate → read the Report (scores, coloured transcript, coach note) |
| **Fix a word or sentence said wrong** | From the Report, choose a word or sentence → listen to the model → say it again → get the result |
| **Track progress over time** | Home shows charts of score, WPM, pitch and clarity → open a past session from History |
| **Report a problem** | From the Guide's Feedback Form or a Report Flag on any box → write what went wrong, optionally attach the session ID or script name → the server posts it to the team's Discord channel (ADR-022); nothing is stored |
| **Keep a regular practice habit** | Add a practice session to the calendar (it can repeat) → get a reminder email → check in when the session opens and practise → the session is marked done |

| Supporting use case | What the system does |
| --- | --- |
| Extract content from a Markdown or text file (PDF removed 08/12/2026) | Only when the learner attaches a `.md` or `.txt` file: its content becomes context for the script |
| Check the request for safety | Blocks prompt injection, harmful content, junk input and material that clearly belongs to another category before the script is generated |
| Generate a script with AI | Uses a matching template first; without one, the LLM writes the script for the topic and length |
| Check the script for safety | When the learner saves or edits a script: Layer 1 rules, and Llama Guard on edit. Use this script is not checked (ADR-026) |
| Record a baseline voice | The learner reads a sample paragraph for about 30 seconds once; the pause rhythm and pitch become the reference for every score |
| Score the speech | Probe → decode → VAD → speech-to-text → align → scoring, against the learner's baseline |
| Write the coach note | Turns the scores and marked words into short feedback; falls back to rule-based sentences |
| Save the session to history | Stores the scores, transcript and audio that the progress charts use |
| Check in to a scheduled session | The server decides whether the check-in is in time; a check-in with an AI script generates the script first |
| Send a reminder email | A scheduled job sends one email before each session unless the learner turned reminders off |

## Non-goals

| Non-goal | Reason |
| --- | --- |
| **No standard pronunciation score** | The Clarity score is based on whether speech-to-text recognises the learner's words, not on a comparison with native pronunciation (ADR-003 section 6.1, ADR-005) |
| **No IELTS / TOEIC score conversion, no certificates** | Scores are only for learners to compare themselves across their own sessions |
| **Not a replacement for a teacher** | There is no teacher role, no classes, no assigning or grading of work. Each learner practises alone |
| **No body language analysis** | No camera, no eye contact or gesture checks. The app only scores the voice |
| **No scoring of free speech** | Scoring always needs a script to compare the speech with |
| **No simulated audience Q&A** | The app only practises the main presentation |

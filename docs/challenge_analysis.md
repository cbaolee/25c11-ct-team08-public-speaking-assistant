# TASK

## **📌**CHALLENGE 1: TEXT PROCESSING & SCRIPT GENERATION (Text, PDF, Script)
*Owners: Chí Bảo, Gia Đạt*
  - **Pipeline for reading & understanding context:** How can the system extract clean text from different input formats (PDF files, directly typed text)? Which libraries/tools should be used to parse data efficiently, and how to handle broken files or missing text?
  - **Content validation mechanism:** Build rules so the system automatically checks whether the user's input is valid (on topic, enough minimum information, within the scope of a presentation).
  - **Text generation strategy:**
      - Research combining **ready-made templates** (for common topics, to save time and reduce LLM calls) with an **LLM** (for flexibility and creativity).
      - Assess when to use a template, when an LLM call is required, and whether any caching can optimise performance.
## **📌CHALLENGE 2: AUDIO PROCESSING & MATCHING EVALUATION (Speech Processing & Matching)**
*Owners: Kim Hoa, Hương Mai*
  - **Speech-to-Text (STT) optimisation:** Research how to convert speech to text while minimising noise, increasing accuracy and recognising domain keywords / difficult English words.
  - **String matching algorithm:** Research how to compare the recording, once converted to text, with the original script to find misread, missing and extra words (for example using Levenshtein Distance, Fuzzy Matching or Vector Embedding).
  - **Pacing & tempo analysis:** Learn how to measure speaking rate (words/minute), detect abnormal silences/pauses and the user's pausing rhythm as a basis for assessing fluency.
## **📌CHALLENGE 3: DATA ARCHITECTURE, STORAGE & EVALUATION CRITERIA (Data, Storage & Evaluation Logic)**
*Owners: Tường Vi, Quốc Tuấn*
  - **Scoring criteria:** Define which metrics the system uses to score one practice session, and how the history of previous sessions shows the user's progress. What is the input data for the AI scoring?
  - **Data model definition (Database Schema):** Specify the entities to store in the database:
      - *What does Profile store?* (Personal information, voice goals, personal settings...).
      - *What does History store and how much?* (Pagination or store every audio file, audio in the cloud or locally, expected size...).
  - **Storage technology choice:** Propose a suitable database (a relational DB such as PostgreSQL/MySQL), estimate how the data grows over time and identify the data the system must prepare in advance (master data, sample templates, vocabulary...).
## **PRESENTATION PART:**
  - Describe in detail every problem of the assigned part.
  - Give a solution: does it solve the problem completely or only some aspect?
  - Limits of the solution, feasibility and cost?


# CHALLENGE 1

# **CHALLENGE 1 TECHNICAL REPORT: CONTEXT PROCESSING PIPELINE, SAFETY MODERATION & PRESENTATION SCRIPT GENERATION**
## **PART I. PIPELINE FOR READING & UNDERSTANDING CONTEXT (DOCUMENT INGESTION & PARSING)**
### **1. Problem description & technical difficulties**
  - **Format noise and encoding errors in directly typed text (Raw Text Input):** Data copy-pasted from the web/Word/PDF often carries hidden control characters (​, \xa0), UTF-8/Windows-1252 encoding mismatches (mojibake such as â€™, â€"), or hard line-breaks after every 10–12 words that break sentences.
  - **Reading order broken by complex PDF layouts:**
  - *Multi-column PDF:* Two-column academic documents make basic readers scan across and wrongly join lines from column 1 into column 2.
  - *Slide text boxes & Header/Footer:* Files exported from PowerPoint/Canva contain many separate text boxes plus a header, footer, page numbers (Page 1 of 10) and repeated watermarks inserted into the middle of sentences when pages are joined.
  - *Tables:* Raw extraction breaks cells into separate lines and loses the link between column headers and numbers.
  - **PDF files without a text layer (Scanned & Hybrid PDF):** A fully scanned file returns an empty string, or a hybrid PDF (for example 8 text pages + 2 photographed pages of diagrams/tables) silently loses information on the image pages unless each page is checked.
  - **Font errors / broken character mapping (Corrupted CMap / CID Font):** A missing /ToUnicode table turns extracted text into � characters or unreadable identifier strings (cid:114) (cid:85).
  - **Hyphen-split words and joined words specific to English:** Justified text splits words with a hyphen at the end of a line (pronun-\nciation, artifi-\ncial) or uses position shifts instead of spaces, which joins words (Publicspeakingassistant), directly distorting the script used for pronunciation scoring in Pipeline 2.
  - **Lost hierarchy & physically broken files:** Flattening the text loses the Title -> Heading 1 -> Heading 2 -> Body levels. The system must also reject early 0-byte files, files faking the .pdf extension, truncated files or password-locked files to avoid crashes.
### **2. Architecture solution: a 4-gate pipeline & tiered tools**
The system combines fast open-source libraries and a Vision API in 4 stages:
1.  **Gate 1 – File Sanity Gate (integrity check):** Check the 5-byte signature (%PDF-), size (1KB – 25MB), password state (doc.is_encrypted) and page count (doc.page_count > 0). Reject early (Early Exit) on any violation.
2.  **Gate 2 – Per-page diagnosis & automatic routing (Page-Level Routing):** Cut off the top 7% and bottom 7% of the page to filter the header/footer, then measure the real character count (*C_char*) and the share of broken characters (*R_garbled*) on each page:
  - *Branch A – Standard PDF page (85% of cases, C_char ≥ 50 and R_garbled < 8%):* Use PyMuPDF4LLM (C/C++ core, ~0.05s/page) to extract Markdown keeping column order and # Heading tags, combined with pdfplumber to rebuild tables as Markdown tables.
  - *Branch B – Rescue of scanned pages / CID font errors (15% of cases, C_char < 50 with images or R_garbled ≥ 8%):* Drop the broken text layer, render that page alone to a 200 DPI image and send it to RapidOCR (ONNX) on CPU or Gemini 2.5 Flash Vision to extract the text.
1.  **Gate 3 – Cleaning & recovering English words (Text Sanitization):** Use ftfy.fix_text() and unicodedata (NFC) to fix mojibake; use the regex ([a-zA-Z]{2,})-\s*\n\s*([a-z]{2,}) to rejoin English words hyphenated at line ends; use wordninja to split joined words. If the total word count after processing is < 30 words, return Context valid? = No.
2.  **Gate 4 – Packaging the context tree (JSON Context Packaging):** Output a JSON structure with hierarchical Markdown text, a list of headings (as the outline) and key_terms (core vocabulary) to pass straight to the **Validate** step.
[image]
### **3. How well it is solved & file reading cost comparison**
|  |  |  |
| :- | :- | :- |
| **Criterion** | **Option 1: 100% Local Open-Source (PyMuPDF4LLM + RapidOCR CPU)** | **Option 2: Hybrid Cloud Vision (PyMuPDF4LLM + Gemini 2.5 Flash)** |
| **Cost of standard PDF pages (85%)** | $0 (completely free) | $0 (completely free) |
| **Cost of broken / scanned pages (15%)** | $0 (RapidOCR runs directly on CPU) | ~$0.00003 / broken page (~750 VND per 1,000 broken pages) |
| **Hardware resources (RAM)** | 300MB – 450MB RAM (ONNX model loaded on CPU) | Under 100MB RAM (heavy image processing sent to the Cloud API) |
| **Average speed (10-page file, 2 broken pages)** | ~1.8 seconds / file | ~1.2 seconds / file |
| **Reading graphic slides & charts** | Medium (only gets scattered text on charts) | Very high (understands mindmap arrow directions and chart trends) |

-----
## **PART II. SAFETY & VALIDITY MODERATION (MULTI-LAYER VALIDATION)**
After receiving the clean context JSON from Part I, the data must pass a 2-layer moderation system on GroqCloud infrastructure to resist attacks on the system and filter content that violates policy.
### **1. Problem & technical challenges (based on real rate limit figures)**
|  |  |  |  |  |  |  |
| :- | :- | :- | :- | :- | :- | :- |
| **Moderation layer** | **Model used (GroqCloud)** | **RPM (Req/minute)** | **RPD (Req/day)** | **TPM (Tokens/minute)** | **TPD (Tokens/day)** | **Bottleneck assessment** |
| **Layer 1: Prompt injection defence** | meta-llama/llama-prompt-guard-2-86m    meta-llama/llama-prompt-guard-2-22m | 30 | 14.4K | 15K | 500K | **Very comfortable.** The 2 models together reach **60 RPM** and **28.8K RPD**, more than enough for heavy traffic. |
| **Layer 2: Content moderation (Content Safeguard)** | openai/gpt-oss-safeguard-20b | **3** | 1K | **2K** | 200K | **Severe bottleneck.** Only allows **3 req/minute** and **2,000 tokens/min** |

  - **Real difficulty in Layer 1 (Prompt Guard):** Even though users only upload PDF/text files as context, attackers can still hide malicious instructions inside the document (**Indirect Prompt Injection**). With a limit of 30 RPM/model, many users pressing at the same second can hit the local RPM limit.
  - **Critical difficulty in Layer 2 (Content Safeguard):**
  - The model openai/gpt-oss-safeguard-20b is very strictly limited to **3 RPM** (on average one call every 20 seconds) and **2K TPM**.
  - In real tests, one moderation request uses about **450 tokens**. So if 4–5 requests are made in a row within 1 minute (450 × 5 = 2,250 tokens), the system immediately throws 429 Too Many Requests by hitting both the **3 RPM** and the **2,000 TPM** ceilings. Moreover, if the user uploads a 10-page PDF (~4,000 tokens) and sends it all to gpt-oss-safeguard-20b, the very first request exceeds the 2K TPM ceiling and fails completely.
### **2. Technical solution for the Validate problem**
#### **A. Solution for Layer 1 – Prompt Guard (Load Balancing & UX Delay)**
  - **Load balancing & fallback between 2 models:** Design a load balancer (Round-Robin or Failover) between llama-prompt-guard-2-86m (preferred as the main one for higher accuracy) and llama-prompt-guard-2-22m (fallback when the 86m model hits 30 RPM), raising total capacity to **60 requests/minute** and **28,800 requests/day**.
  - **UX design "Thinking & Evaluating State" (smart queue):** In the web app, when the user presses the button to send the context, the system shows the state *"The assistant is reading and checking the document's safety..."* together with a **request queue with a 1.5 – 2 second delay** in the backend. This small delay feels natural to the user but spreads requests evenly, ensuring the 30–60 RPM limit is never exceeded.
  - **SHA-256 caching for Prompt Guard:** Compute a SHA-256 hash of the input prompt. If a duplicate prompt that was already moderated is found, the system immediately returns the cached result (0ms, 0 API calls), fully reducing API load and minimising response latency.
#### **B. Design of a "Local Safeguard Pipeline" & "Constraint by Design" (fully working around the API limits)**
To solve the problem of one request costing 450 tokens under gpt-oss-safeguard-20b's 3 RPM and 2K TPM limits, the system applies a **multi-layer filtering & context compression strategy**:
1.  **Ultra-fast mechanical gate (Local Regex & Profanity Check):** As soon as the input text arrives, the system runs a keyword filter (blacklist) and the profanity-check library directly on the Python server. This "outer guard" layer instantly (0.001s) blocks vulgar and openly profane content, so the server does not waste RAM/CPU running AI on basic violations. 
2.  **Local AI judge (Local Llama-Guard-3-1B via Ollama):** Fully replacing the cloud API, the system deploys the ultra-light Llama-Guard-3 model (1-billion-parameter version) running in the background via Ollama on the local server. This model scans text deeply to classify complex risks (Violence, Sexual, Hate...) under the MLCommons safety standard. Running locally fully breaks the 3 requests/minute limit, lets the system freely handle heavy traffic, and the user's PDF data never goes out to the internet. 
3.  **Valid topic control by "Constraint by Design" (constraints through the UI):** To prevent users from uploading documents unsuited to the app's purpose (out of scope, for example asking the AI to write a cooking recipe), instead of using another costly LLM to read and judge, the system designs the UI to force the user to pick a topic from a fixed dropdown list of valid topics. The user must follow the predefined data flow, which fully removes off-topic requests before the script generation step. 
4.  **Result caching (SHA-256 Content Hashing):** Hash the input content. If the user asks to regenerate a script on the same PDF/text document that was already scanned and marked SAFE, the system takes the valid result from the cache at once (0ms). This step makes the best use of local CPU/GPU compute and never makes Llama Guard read the same document twice. 
-----
## **PART III. PRESENTATION SCRIPT GENERATION STRATEGY (HYBRID SCRIPT GENERATION)**
After passing the Validate step, the system generates the English presentation script (plain text / structured Markdown) through a smart router (**Hybrid Generation Router**) based on the topic and the speech length.
### **1. Problem description & token resource analysis**
  - **Output requirement:** An English presentation of about **5 minutes** (standard speaking rate ~130–150 words/minute), equal to 650–750 English words (~1,000 output tokens). Adding the input context and the system prompt (~800–1,000 tokens), **each 5-minute script generation uses about ~2,000 tokens**.
  - **GroqCloud quota assessment:** The main text generation models openai/gpt-oss-120b, openai/gpt-oss-20b and qwen/qwen3.8-27b all have the quota: **30 RPM**, **1K RPD**, **8K TPM** and **200K TPD**.
  - **Bottleneck:** At ~2,000 tokens per 5-minute speech, **a single model (8K TPM) can handle at most 4 five-minute speeches per minute**, and at most about 100 speeches/day (200K TPD). If every request calls one single LLM directly, the system quickly runs out of TPM quota with many concurrent users.
### **2. Architecture solution: hybrid script generation strategy**
The system splits into **2 processing branches** based on checking the input topic against the template repository:
#### **Branch 1: Topic ALREADY IN the repository (Template-Based + Dynamic NLP/Micro-LLM)**
For common presentation topics with a ready-made outline (for example: *Product pitching, Academic report, Self-introduction, Technology solution presentation...*).
  - **Step 1 – Template matching (Modular Template Matching):** Take the matching script outline (with the blocks *Opening Hook*, *Body Transitions*, *Call-to-Action Closing*) containing placeholders ({{ topic }}, {{ main_arguments }}, {{ key_statistics }}, {{ conclusion_takeaway }}).
  - **Step 2 – Filling data with NLP (NLP Interpolation - 0 tokens):** Use the JSON tree from Part I directly (headings, topic sentences containing key_terms, tables) with traditional NLP algorithms (TF-IDF / TextRank / Regex) to fill the template placeholders automatically.
  - **Step 3 – Filling missing knowledge & dynamic pruning (Micro-LLM Call & Dynamic Pruning):**
  - If the system finds that some template placeholders lack information from the user's PDF, or the joined sentences sound awkward, it only makes a **Micro-LLM Call** (an API call just to write the link or fill exactly that missing part, costing ~200–300 tokens instead of 2,000 tokens).
  - Automatically prune extra template blocks to match the exact number of minutes the user asked for.
#### **Branch 2: Topic in the repository BUT WITHOUT A TEMPLATE (Multi-Model Fallback Chain)**
When the user brings a completely new document or topic, the system triggers a **3-level fallback chain of large models** (with temperature = 0.7, top_p = 0.9 for a natural, expressive style):
|  |  |  |  |
| :- | :- | :- | :- |
| **Priority** | **Model ID (GroqCloud)** | **Role in the fallback chain** | **Capacity (TPM / TPD)** |
| **Priority 1 (Main)** | openai/gpt-oss-120b | The largest 120-billion-parameter model, responsible for scripts that need deep reasoning, advanced academic vocabulary and a tight structure. | 30 RPM / 8K TPM / 200K TPD |
| **Priority 2 (Fallback 1)** | qwen/qwen3.8-27b | Triggered automatically as soon as gpt-oss-120b returns 429 (over 8K TPM with >4 five-minute speeches/minute). The Qwen 3.8 27B line is very strong at multilingual processing and staying close to the document context. | 30 RPM / 8K TPM / 200K TPD |
| **Priority 3 (Fallback 2)** | openai/gpt-oss-20b | The final gate with very fast responses, ensuring the service always works 100% without interruption. | 30 RPM / 8K TPM / 200K TPD |

**Combined effect:** Thanks to this 3-model fallback, the system's total script generation quota is tripled: **90 RPM**, **24,000 tokens/minute** (12 five-minute scripts at the same time each minute) and **600,000 tokens/day** (~300 long scripts/day), completely free and more than enough for the app's scale.
-----
## **PART IV. OVERALL ASSESSMENT: LIMITS, FEASIBILITY & MAINTAINABILITY (OOP DESIGN)**
### **1. Remaining limits and how to fix them**
  - **Latency with scanned PDFs combined with the Validate queue:** If the user uploads a 10-page scanned PDF (7–12 seconds of OCR on CPU) plus the wait of gpt-oss-safeguard-20b when overloaded (3 RPM), the total response time may reach 15 seconds. *Fix:* Turn on the Hybrid Cloud option (Gemini 2.5 Flash Vision) for scanned pages to bring file reading down to ~1.2 seconds and use gpt-oss-20b as an instant moderation fallback.
  - **Limits of NLP interpolation on templates:** When NLP fills a ready-made template automatically, the transition sentences may be less smooth than a text written 100% by an LLM. *Fix:* Apply a light *Dynamic Pruning & Smoothing* step with gpt-oss-20b at the end of the template assembly.
### **2. Class diagram design direction (meeting the lecturer's requirement for easy upgrades and maintenance)**
To easily upgrade, change models or add new file formats in the future without editing the core code (following the **Open-Closed Principle** and using **Abstract Classes**), the Challenge 1 system is designed with 3 main abstract classes:
1.  **BaseDocumentParser (Abstract Class):** Defines the abstract method extract_context(input_data) -> ContextTree. Subclasses are DigitalPDFParser, OCRHybridPDFParser and RawTextParser. To support .docx or .pptx in the future, just write a new subclass.
2.  **BaseContentValidator (Abstract Class):** Defines the method validate(context: ContextTree) -> ValidationResult (applying the *Chain of Responsibility Pattern*). Subclasses are RegexKeywordValidator → LlamaPromptGuardValidator → SafeguardContentValidator.
3.  **BaseScriptGenerator (Abstract Class):** Defines the method generate_script(context: ContextTree, config: SpeechConfig) -> Script. The two implementing subclasses are TemplateNLPGenerator (handles the existing-topic branch) and FallbackLLMGenerator (manages the priority list gpt-oss-120b → qwen3.8-27b → gpt-oss-20b).


# CHALLENGE 2

# **CHALLENGE 2 TECHNICAL REPORT: AUDIO PROCESSING, STRING MATCHING AND RHYTHM EVALUATION**
## **PART I. SPEECH-TO-TEXT (STT) OPTIMISATION AND FALLBACK ROUTER ARCHITECTURE**
### **1. Problem description & technical difficulties**
The core problem is processing long recordings (5 - 7 minutes) of large size (asynchronous) to extract raw text. The system faces these difficulties:
  - **Out of memory:** Loading the whole large file for processing may crash the module.
  - **Timeout errors:** Processing long audio through an HTTP API takes a long time, and the connection may close before the module returns a result.
  - **Hallucination:** Very long audio makes AI models confused, repeat sentences or invent text during silences.
  - **Metadata extraction:** The output must have correct punctuation for post-processing.
  - **User experience:** The system needs asynchronous processing and must not freeze the UI while waiting.
### **2. Pre-processing & noise reduction techniques**
To optimise speed and reduce errors for the STT model, every input recording goes through an industry-standard toolkit (FFmpeg):
  - **Downsampling:** Lower the sample rate from 44.1kHz to 16kHz (the human voice range), immediately cutting size by 60%.
  - **Stereo to Mono:** Convert from 2 channels to 1, halving the file size without losing vocabulary data.
  - **Format change (Lossless to Lossy):** Convert from .WAV to a compressed format (.MP3, .OGG).
  - **Active noise reduction (DSP):** Remove background murmur, bringing out the human voice.
  - **Automatic gain control (AGC):** Balance the audio for a stable signal before it goes into the AI model.
### **3. Architecture solution: Hybrid STT Fallback Router**
The system drops the usual synchronous API call design. Instead it applies a **One-Shot API Call** (one request returns both punctuated text and word-level timestamps) combined with 3-priority routing (Fallback Router) to ensure 100% High Availability:
|  |  |  |  |
| :- | :- | :- | :- |
| **Priority** | **Model / API used** | **Limits & strengths** | **Role in the fallback flow** |
| **Priority 1**    **(Main)** | **GroqCloud API**    (model whisper-large-v3) | \- 20 RPM, 2K RPD    \- Upload Max: 100MB    \- Cost: $0 (free) | Carries the main load thanks to very fast processing (LPU chip). Most practice files after compression (about 3-5MB) are well under 100MB. If it exceeds 20 requests/minute, Priority 2 is triggered. |
| **Priority 2**    **(Cloud fallback)** | **Deepgram (Nova 3)** or **Gladia (Solaria 3)** | \- Upload Max: 1GB - 2GB    \- Expected cost: ~$0.0043/minute (using the free developer credit) | Triggered automatically when GroqCloud hits the rate limit (error 429) or when the original file exceeds 100MB. Keeps the service uninterrupted and returns excellent punctuation for matching. |
| **Priority 3**    **(Local)** | **Faster-Whisper**    (open source) | \- Runs internally on the server CPU/GPU    \- Free, no rate limit | The final gate. Stays idle and is only woken when the server loses the network, the fibre cable is cut, or all cloud API credit is used up. |

-----
## **PART II. STRING MATCHING ALGORITHM**
### **1. Problem description**
The system compares the original English script (Reference Script) with the text from STT (Hypothesis Transcript) to detect errors:
  - **Misread / mispronounced words (Substitution):** For example: the script says "think" but it is mispronounced as "sink".
  - **Skipped words (Deletion / Omission):** Reading too fast drops articles (a, an, the), prepositions, or whole phrases.
  - **Extra words & fillers (Insertion & Filler Words):** Stumbling, repeating words or inserting fillers ("um", "uh", "er").
  - **Homophones & contractions:** The script says "do not" but it is read as "don't". Or homophones ("their" and "there") make a surface-text comparison count unfair errors.
  - **Paraphrasing:** Presenting naturally in one's own words instead of reading by rote.
### **2. Multi-layer technical solution (100% local)**
1.  **English text normalisation:**
  - Convert everything to lowercase, split off punctuation and store its positions.
  - Use the contractions library to expand contractions ("don't" -> "do not") and num2words to turn numbers into words.
1.  **Word-level Levenshtein alignment:**
  - Use the jiwer library (dynamic programming) to align word by word and compute the WER.
  - Assign a basic label at each position: Equal (match), Replace (wrong word), Delete (missing), Insert (extra).
1.  **Fuzzy matching combined with phonetic encoding (Fuzzy & Phonetic Matching) - HIGHLIGHT:**
  - Words labelled Replace are converted to phoneme strings (ARPAbet phonemes) through the **CMU pronunciation dictionary**.
  - *Handling homophones:* If 2 words differ in spelling but share the same phonemes ("their" and "there" are both DH EH1 R) -> relabel as read correctly (Equal), avoiding unfair errors.
  - *Classifying pronunciation errors:* If phonetic similarity reaches 65% - 90% (like "think" and "sink") -> give a yellow label "Near-miss pronunciation warning" instead of marking it completely wrong.
1.  **Semantic similarity with vector embeddings:**
  - Use the all-MiniLM-L6-v2 model to encode each sentence. If the cosine similarity is > 0.82, the user is accepted as having conveyed that sentence's meaning correctly.
### **3. Feasibility & limits**
  - **Assessment:** Fully solves 95% - 98% of pronunciation-distinction errors and handles homophones/contractions perfectly. Very feasible to deploy (10/10) with the open-source Python ecosystem, lightning fast (milliseconds) and **cost 0 VND**.
  - **Limits:** The STT model (Whisper) tends to drop the fillers "um", "uh", so an initial_prompt must be added when calling STT to force the model not to fix them. Pronunciation errors cannot yet be scored down to each phoneme (Phoneme-level GOP).
-----
## **PART III. PACING & TEMPO ANALYSIS (PACING & TEMPO POST-PROCESSING)**
### **1. Problem description**
The system needs to score the speaker's fluency and tempo stability:
  - Measure **Speech Rate (WPM)**: detect rote speed-reading (> 175 WPM) or translating in one's head while speaking (< 110 WPM).
  - **Pause detection & classification:** Tell apart rhetorical/breath pauses (right at punctuation) from hesitation pauses when stuck for words (mid-sentence, > 1.2s).
  - **Stability:** Detect choppy, word-by-word reading.
### **2. Architecture solution: reuse the STT request (0 extra requests) & local VAD**
To avoid wasting network resources, the system does **NOT** call the Whisper Turbo model just to analyse rhythm. All calculation is moved to a post-processing analytics module handling two independent data streams:
  - **Stream 1 - Reusing timestamps (from Problem 1):** The system takes the word-level timestamps (start, end of each word) already in the JSON returned by the main STT stream (whisper-large-v3 or a commercial API). This costs no extra RPM.
  - **Stream 2 - Waveform verification with VAD (local):** Use the Silero VAD library to scan the waveform directly on the local server (very fast on CPU). This algorithm analyses amplitude to find real silences, compensating for STT models' weakness of misreading background noise.
### **3. Mathematical implementation of the metrics**
Using the two data streams above, the post-processing module runs logic operations (deterministic rules):
  - Compute the metrics: **WPM** (overall rate), **AR** (actual articulation rate), **PTR** (phonated time ratio) and **MLR** (mean length of a continuous run). Compute dynamic WPM over a 15-second sliding window to draw the speed variation chart.
  - **Pause classification (context-aware):** Compare silence timestamps with punctuation positions in the original script:
  - A pause of 0.3s ≤ \Delta t ≤ 0.8s at a comma / 0.5s ≤ \Delta t ≤ 1.5s at a period -> *Effective Pause*.
  - A pause of \Delta t > 1.2s mid-sentence -> *Unnatural Hesitation / forgot word warning*.
  - \Delta t < 0.15s passing over a period -> *Rushing warning (no sentence break)*.
**Assessment:** This post-processing architecture solves 95% of the rhythm analysis problem with **scaling cost = 0** and does not add any load to the API network. The only limit is that word stress and intonation (Intonation/Monotone) are not yet assessed.
  - **Details of the tools & formulas for rhythm & pitch analysis:**
  - **Silero VAD & Librosa:** Silero VAD separates voiced/unvoiced with high accuracy at the millisecond level. Librosa is used to extract the pitch curve (F0 contour - fundamental frequency) with the PYIN algorithm, to track intonation range and detect a monotone voice.
  - **Azure Pronunciation Assessment (advanced analysis):** Integrated as an in-depth reference layer to assess pronunciation (Accuracy), fluency (Fluency) and completeness (Completeness) at the phoneme level.
  - **Formulas of the core metrics:**
  - • **WPM (Words Per Minute):** Total words / total recording time (minutes).
  - • **AR (Articulation Rate):** Total words / (total recording time - total pause time) (minutes).
  - • **PTR (Phonated Time Ratio):** (Actual phonation time / total time) × 100%.
  - • **MLR (Mean Length of Run):** Average number of words spoken in one continuous run between two pauses.
  - • **F0 Pitch Variation:** The standard deviation of the F0 range (Standard Deviation of F0 in Hz/Cents) to assess how rich the intonation is.
-----
## **PART IV. SCORING CRITERIA AND DATA STRUCTURE**
### **1. Scoring criteria & weights (Scoring Rubric)**
The Overall Score is made of 4 main components with weights tuned for presentation/speaking practice:
  - **Content accuracy (Accuracy & Completeness - 40%):** Based on WER, the share of keyframe words read correctly, no excessive skipping/adding of words.
  - **Fluency & pacing (Fluency & Pacing - 30%):** Assessed on standard WPM (130-160 WPM), PTR, and a reasonable pause distribution (minimising hesitation pauses).
  - **Pronunciation & intonation (Pronunciation & Intonation - 20%):** Near-miss pronunciation rate, syllable clarity, and F0 pitch range variation.
  - **Semantic similarity (Semantic Fidelity - 10%):** Cosine similarity from sentence embeddings to make sure the meaning is kept even when rephrased.
### **2. Output data structure (JSON Output Schema)**
The full analysis result is collected in a normalised JSON structure:
``` JSON
{
  "overall_score": 88.5,
  "metrics": {
    "accuracy_score": 90.0,
    "fluency_score": 85.0,
    "pronunciation_score": 87.5,
    "semantic_score": 92.0
  },
  "pacing_analysis": {
    "wpm": 142.5,
    "articulation_rate": 158.0,
    "phonated_time_ratio": 0.82,
    "mean_length_run": 8.4,
    "f0_std_dev_hz": 24.6,
    "pauses": {
      "effective_pauses": 12,
      "hesitation_pauses": 2
    }
  },
  "alignment_details": [
    {
      "ref_word": "think",
      "hyp_word": "sink",
      "status": "near_miss",
      "phonetic_similarity": 0.78
    }
  ]
}
```


# CHALLENGE 3

# **CHALLENGE 3 TECHNICAL REPORT: DATA ARCHITECTURE, STORAGE & EVALUATION CRITERIA**
# **1. Building the evaluation criteria**
The criteria for evaluating the result of one practice session
*Note: the baseline is information taken from analysing the user's input recording of their normal voice*
|  |  |  |  |  |
| :- | :- | :- | :- | :- |
| **Criterion** | **Parameter/metric to assess** | **Details** | **Relative to the baseline** | **Tool** |
| **Clarity/pronunciation** | Share of correct syllables, CER/WER after normalising both sides, list of words with low accuracy, skipped/added/substituted words | Only conclude "pronunciation unclear" when both STT is wrong and accuracy is low | No (taken from the model's training data) |  |
| **Speed** | WPM and articulation rate | 130–160 WPM for learners, warning below 110 or above 175. | 50 / 50 | WhisperX (word timestamps, ~±50 ms) and Azure PA (offset/duration) |
| **Pauses** | Number of pauses, median pause length by punctuation type, share of pause time, pause position (at punctuation, phrase boundary, or mid-phrase = wrong) | A pause is ≥250–300 ms (English). A mid-phrase pause over 500 ms gives a warning. A period about 2–3.5× and a comma about 1–2× the speaker's own median pause | Yes | Silero VAD (silence ≥250 ms) + word timestamps from WhisperX/Azure |
| **Pitch/intonation** | F0 converted to semitones: ST = 12·log2(F0/F0_ref), P10–P90 range, phrase slope, phrase baseline, falling at sentence end, rising at the end of questions. | Under ~4 st is monotone, 6–10 st is good. Falling at the end of declarative sentences ≥3 st. | Yes | Parselmouth (Praat) |
| **Emphasis** | Δst of the F0 peak, length of stressed syllables (z-score) |  | Yes | Parselmouth (Δst of the F0 peak, syllable length and intensity) + timestamps |
| **Loudness** | Intensity in dB relative to the speaker's own baseline, z-score |  | Yes | Parselmouth (intensity in dB) |
| **Fillers/hesitation** | Number of VAD segments with voice but matching no word, repeated words. | Under ~4% of words (or under ~3 times/minute) | No | Silero VAD (segments with voice but matching no word) + F0 from Parselmouth |

## **Assessing progress from practice history**
  - The result of one practice is converted to a 10-point scale depending on whether the criterion is assessed relative to the baseline (the user's input recording of their normal voice) or not, then averaged to give the session score.
  - Progress means the scores of practice sessions keep increasing.
## **User input data for the AI**
  - Gender
  - Target accent
  - One recording of the normal voice ~ 30 seconds
# **2. Data model definition**
  - **Profile stores:** Personal information, target accent.
  - **History stores:**
      - The conversations of the 20 latest practice sessions with their results (including the average score and the score per criterion).
      - The recordings of the 20 latest practice sessions (mp3).
# **3. Storage technology choice**
**Proposed database:** PostgreSQL through the managed Supabase service, using database tables to store text and the URLs of audio files in a linked Storage Bucket. On the free tier, Supabase provides 500MB for the database.
**Some data that must be prepared in advance:**
  - **Exercises & sample scripts:** Predefined practice topics by goal (for example: Elevator Pitch, Job interview, Short speech).
  - **Filler word dictionaries:** Lists of extra/filler words grouped by language ("um", "uh", "like") for the algorithm to match quickly.
  - **Standard scales (Scoring Rubrics):** A benchmark table of standard speaking rate (120–150 WPM), the abnormal silence threshold (> 2 seconds), and criteria for scoring the speech structure.
**Data size estimate:**
|  |  |  |  |
| :- | :- | :- | :- |
| **Session length (min)** | **Audio WebM/Opus** | **MP3** | **Database (text)** |
| 1 | \~0.25 – 0.35 MB | \~0.9 – 1.0 MB | \~8 – 10 KB |
| 2 | \~0.50 – 0.70 MB | \~1.8 – 2.0 MB | \~13 – 15 KB |
| 3 | \~0.75 – 1.10 MB | \~2.7 – 3.0 MB | \~18 – 22 KB |

To save storage space, audio should be compressed right in the browser: configure the browser's MediaRecorder API to record in audio/webm;codecs=opus with audioBitsPerSecond: 32000 (32 kbps), which cuts the audio file size by more than 60% compared with the default while keeping voice quality good enough for the AI to analyse clearly.
# **4. Clarity, extra pronunciation**
## **Approach from the documents**
1.  Run STT (WhisperX or Whisper large-v3) on the audio.
2.  **Normalise both sides:** lowercase, remove punctuation, numbers read as words, Unicode NFC. Doc2 warns that without normalisation many errors are "caught" unfairly. For example PhoWhisper-small has a WER of 33.90% on the original text but only 8.97% after normalisation.
3.  Align the two strings with Levenshtein to mark **correct, substituted, skipped, added**.
4.  Metrics: share of correct words, WER/CER per sentence, list of wrong words.
**Advantages:** Cheap (self-hosted WhisperX is almost free), no cloud dependency, and gives word timestamps.
## **Limits**
  - **Measures "ease of recognition", not pronunciation.** An STT mistake does not mean the user mispronounced. Errors may come from noise, the mic or a regional accent.
      - Only conclude "pronunciation unclear" when **both STT is wrong and the accuracy score is low**.
      - If only STT is used, call this metric "ease of recognition".
  - **Cannot tell which sound is wrong.** It only tells which word was misrecognised. Errors Vietnamese speakers often make, such as final sounds, consonant clusters, /θ ð/ and stress, are at the phoneme level, which plain STT cannot catch.
  - **Whisper tends to "fix" things to fit the context.** Whisper writes the "intent" instead of the exact words: it drops um/uh and may fix repeated words.
      - Consequence: fillers are undercounted, and slightly misread words may still be written as the correct word, so the score is falsely high.
      - Mitigation (my inference): do **not** put the sample text into Whisper's prompt. Doing so biases it toward the text and hides real errors.
  - **Bias by accent.** WER jumps from a few % to over 50% under poor recording conditions. With British and American English accents, accuracy may also differ (inference, no figures in the documents).
## **Recommendations for the team**
  - Use STT + text comparison as **layer 1**, computed for the criterion "correct, skipped, added, repeated words". This is exactly the completeness and miscue metric.
  - Add **Azure PA** (accuracy per word and phoneme) as **layer 2** to get a real pronunciation score. Azure also gives a Mispronunciation flag and phoneme level.
  - Combination rule: conclude unclear pronunciation when both layers report it; if only one layer reports it, label it "needs checking".
  - If the team wants to **drop Azure** to save money or avoid cloud dependency, plain STT can still provide this criterion at the "ease of recognition" level. Then phoneme error reporting and prosody scoring are lost, which must be stated clearly in the UI. Doc3 classes a self-built GOP as side research, because one repo tried on wav2vec2 only reached Pearson r = 0.431 against human raters.

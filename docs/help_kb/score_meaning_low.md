---
id: score_meaning_low
questions:
  - Why is my Meaning match score low?
  - My meaning match is low but I did not say the words wrong.
  - Why did a sentence fail Meaning match?
actions: [open_guide:evaluate]
screens: [Report, Component Detail]
---

{{t:report.pS}} is counted per sentence, not per word. A sentence passes only when what the app heard for that whole sentence means the same as the script. So all words can look right and the sentence can still fail when:

- you skipped or repeated part of the sentence, or joined two sentences without a pause, so some words were counted in the next sentence;
- the recording missed a few words (noise, a quiet voice, or stopping early);
- you changed the word order or swapped a few words.

Open the score in the report to see which sentences failed, and read them again clearly with a short pause between sentences. {{t:report.pS}} is only 10% of the overall score.

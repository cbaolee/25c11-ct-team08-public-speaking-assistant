/* ---------- Pending practice recording (ADR-020 D5) ----------
   Pure rules for the record kept in IndexedDB until the server has scored it. No DOM, no IndexedDB. */

const PICKER_TABS = ['mine', 'sample', 'own'];

/* Answers of POST /api/evaluate (or its job) that refuse the audio itself: sending the same file again fails too.
   Any other failure is not the audio's fault, so the recording is kept (ADR-020 D5). */
const NON_RETRIABLE_EVAL_CODES = new Set(['too_long', 'too_large', 'no_audio_stream', 'unsupported_format', 'corrupt']);

/* True when the kept recording must be dropped instead of offered again after a reload. */
export function isNonRetriableEvalError(code) {
  return NON_RETRIABLE_EVAL_CODES.has(code);
}

/* The picker tab the recording was made from. Records saved before the tab was kept use 'mine'. */
export function recoveryTab(rec) {
  return PICKER_TABS.includes(rec.tab) ? rec.tab : 'mine';
}

/* The record's script in the shape of S.texts[tab], so Practice can show it and send it again. */
export function recoveryText(rec) {
  const { id, title, short, text, topic, category, scriptKind } = rec.txt;
  return {
    id: id || null,
    title: title || short || '',
    short: short || '',
    text,
    topic: topic || null,
    ...(category ? { category } : {}),
    ...(scriptKind ? { scriptKind } : {}),
  };
}

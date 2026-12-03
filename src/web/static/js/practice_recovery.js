/* ---------- Pending practice recording (ADR-020 D5) ----------
   Pure rules for the record kept in IndexedDB until the server has scored it. No DOM, no IndexedDB. */

const PICKER_TABS = ['mine', 'sample', 'own'];

/* The picker tab the recording was made from. Records saved before the tab was kept use 'mine'. */
export function recoveryTab(rec) {
  return PICKER_TABS.includes(rec.tab) ? rec.tab : 'mine';
}

/* The record's script in the shape of S.texts[tab], so Practice can show it and send it again. */
export function recoveryText(rec) {
  const { id, title, short, text, topic } = rec.txt;
  return { id: id || null, title: title || short || '', short: short || '', text, topic: topic || null };
}

/* Pure helpers for the Home screen (no DOM, no imports), so node:test can load them. */

/* Text key and variables of the main Home action for a user with sessions.
   `advice` is the first adviceList item; it is undefined when no sub-score is known. */
export function heroCta(advice) {
  return { key: 'home.ctaFocus', vars: advice ? { area: advice.area.toLowerCase() } : {} };
}

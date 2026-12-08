/* ---------- Reload Place: a reload (F5, pull to refresh) comes back to the same screen ----------
   When the page goes away, the screen, the report shown and the scroll position are kept in
   sessionStorage (this tab only). After the next log in on that tab, auth_panel.js reopens them.
   Closing the tab forgets it, and an old or another user's place is not used. */
const KEY = 'psa.reload.place';
const MAX_AGE_MS = 10 * 60 * 1000;   // a reload is quick; an older place is stale
export const PLACE_SCREENS = ['home', 'scriptStudio', 'practice', 'schedule', 'guide', 'profile', 'settings', 'report'];

/* What to keep for this state, or null when there is nothing worth coming back to */
export function placeOf(state, scrollY, now) {
  if (!state.user || state.view !== 'app' || !PLACE_SCREENS.includes(state.screen)) return null;
  const practiceSession = state.screen === 'practice' && state.practiceReport?.session?.remote && state.practiceReport.session.id ? state.practiceReport.session : null;
  const screen = practiceSession ? 'report' : state.screen;
  const session = practiceSession ? practiceSession.id : state.screen === 'report' && state.currentSession ? state.currentSession.id : null;
  if (state.screen === 'report' && !session) return null;
  return { user: state.user.id, screen, from: practiceSession ? 'practice' : state.from || null, session, scroll: Math.max(0, Math.round(scrollY || 0)), at: now };
}
export function savePlace(storage, place) {
  try { if (place) storage.setItem(KEY, JSON.stringify(place)); else storage.removeItem(KEY); } catch (_) { /* storage blocked */ }
}
/* The kept place of this user, used once (removed when read) */
export function takePlace(storage, userId, now) {
  let place = null;
  try { place = JSON.parse(storage.getItem(KEY) || 'null'); storage.removeItem(KEY); } catch (_) { return null; }
  if (!place || place.user !== userId || !(now - place.at >= 0 && now - place.at < MAX_AGE_MS)) return null;
  return PLACE_SCREENS.includes(place.screen) ? place : null;
}

import { go } from './nav.js';
import { openReport as openFeedbackModal } from './modals/feedback_form.js';
import { openSettings } from './modals/settings_modal.js';
import { openHistoryCharts } from './screens/home.js';
import { openReport } from './screens/history.js';
import { openTodayEvent } from './screens/schedule.js';
import { S } from './state.js';
import { $ } from './utils.js';

/* ---------- Nav Chips of the Help Assistant ----------
   The server answers with action ids only (never a URL). Each id the server may send
   (ALLOWED_ACTIONS in src/app/help/actions.py) has one entry here: the chip label (help.act.* in
   i18n.js) and what a click does. tests/help/test_help_actions_parity.py keeps both lists equal. */
const GUIDE_IDS = { home: 'gHome', script: 'gScript', practice: 'gPractice', schedule: 'gSchedule', profile: 'gProfile', evaluate: 'gScore', feedback: 'gTeam' };

function openGuideAt(section) {
  go('guide');
  // the Guide builds its sections on first open: scroll once they are in the page
  setTimeout(() => {
    const el = document.getElementById(GUIDE_IDS[section]);
    if (!el) return;
    const hh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hh')) || 64;
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - hh - 20, behavior: 'auto' });
  }, 80);
}
function openSettingsAt(pane) {
  openSettings();
  const item = $('[data-settings="' + pane + '"]');
  if (item) item.click();
}
function openLatestReport() {
  const latest = (S.sessions || []).filter(s => s.sc && s.sc.overall != null).sort((a, b) => b.ts - a.ts)[0];
  if (latest) openReport(latest.id); else go('home', { scrollTo: 'histSection' });
}

export const HELP_ACTIONS = {
  'open_home': { label: 'help.act.home', run: () => go('home') },
  'open_history': { label: 'help.act.history', run: () => go('home', { scrollTo: 'histSection' }) },
  'open_latest_report': { label: 'help.act.latestReport', run: openLatestReport },
  'open_weekly_report': { label: 'help.act.weeklyReport', run: () => go('home', { scrollTo: 'weeklyCard' }) },
  'open_history_charts': { label: 'help.act.historyCharts', run: () => { go('home', { scrollTo: 'histSection' }); setTimeout(openHistoryCharts, 0); } },
  'open_script_studio': { label: 'help.act.scriptStudio', run: () => go('scriptStudio') },
  'open_practice': { label: 'help.act.practice', run: () => go('practice') },
  'open_schedule': { label: 'help.act.schedule', run: () => go('schedule') },
  'new_practice_event': { label: 'help.act.newEvent', run: () => { go('schedule'); setTimeout(openTodayEvent, 0); } },
  'open_profile': { label: 'help.act.profile', run: () => go('profile') },
  'open_settings': { label: 'help.act.settings', run: () => openSettings() },
  'open_settings:permissions': { label: 'help.act.setPermissions', run: () => openSettingsAt('permissions') },
  'open_settings:audio': { label: 'help.act.setAudio', run: () => openSettingsAt('audio') },
  'open_settings:speed': { label: 'help.act.setSpeed', run: () => openSettingsAt('speed') },
  'open_settings:password': { label: 'help.act.setPassword', run: () => openSettingsAt('password') },
  'open_settings:delete': { label: 'help.act.setDelete', run: () => openSettingsAt('delete') },
  'open_feedback': { label: 'help.act.feedback', run: () => openFeedbackModal('Help Panel') },
  'open_guide:home': { label: 'help.act.guideHome', run: () => openGuideAt('home') },
  'open_guide:script': { label: 'help.act.guideScript', run: () => openGuideAt('script') },
  'open_guide:practice': { label: 'help.act.guidePractice', run: () => openGuideAt('practice') },
  'open_guide:schedule': { label: 'help.act.guideSchedule', run: () => openGuideAt('schedule') },
  'open_guide:profile': { label: 'help.act.guideProfile', run: () => openGuideAt('profile') },
  'open_guide:evaluate': { label: 'help.act.guideEvaluate', run: () => openGuideAt('evaluate') },
  'open_guide:feedback': { label: 'help.act.guideFeedback', run: () => openGuideAt('feedback') }
};

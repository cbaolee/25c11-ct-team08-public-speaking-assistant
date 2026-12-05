/* Guide screen: one Feature Carousel per part of the app, a Guide TOC, and the Feedback Form at the end.
   Every slide shows copies of app parts drawn with sample data (guide_snapshots.js), plus a looping finger
   that shows what to do. The copies live in a shadow root that uses the app's own CSS, so they look the
   same and their ids never clash with the real page. Every user sees the same pictures. */
import { GUIDE_SNAPSHOTS } from '../guide_snapshots.js';
import { T } from '../i18n.js';
import { RENDER, S } from '../state.js';
import { initFeedbackForms, openReport as openFeedbackModal, showGuideContext } from '../modals/feedback_form.js';
import { endLeaving, go } from '../nav.js';
import { weeklyCardHtml } from './weekly_card.js';
import { $, $$ } from '../utils.js';

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- 1. Copies of real app parts ---------- */
const RAW = {};
const SNAP = new Proxy(RAW, { get: (t, k) => (t[k] ? t[k].cloneNode(true) : null), set: (t, k, v) => { t[k] = v; return true; } });   // every use gets its own copy
let SHEET = null;
function appSheet() {
  if (SHEET) return SHEET;
  SHEET = new CSSStyleSheet();
  // the app's own CSS files (<link>); a sheet from another site (fonts) cannot be read and is skipped
  const rules = [...document.styleSheets].map(sh => { try { return [...sh.cssRules].map(r => r.cssText).join('\n'); } catch (e) { return ''; } });
  SHEET.replaceSync(rules.join('\n') + LOCAL_CSS);
  return SHEET;
}
const copy = el => { if (!el) return null; const c = el.cloneNode(true); c.removeAttribute('hidden'); return c; };
const html = s => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content.firstElementChild; };

function capture() {
  for (const [k, v] of Object.entries(GUIDE_SNAPSHOTS)) { const el = v && html(v); if (el) { el.removeAttribute('hidden'); SNAP[k] = el; } }
}

/* ---------- 2. Slides ---------- */
/* Each slide: title, one line, build(root) puts app parts in the shadow root, and steps the finger
   plays in a loop: { at: selector in the copy, tap: bool, run(root): change shown after the tap, wait } */
const W = 1040;   // width the copies are laid out at, then scaled to the stage
const PHONE_W = 375;   // the same on a phone: a phone screen's width
/* narrower layout width for small parts, so they are not drawn tiny */
const WIDTHS = { 'Your next step': 1040, 'Today\'s practice': 860, 'Your weekly report': 1000, 'All your charts': 680, 'Chat with the assistant': 780, 'Topic and length': 860, 'Use your own material': 860,
  'Saved scripts': 600, 'Read with the highlight': 820, 'Record your voice': 640, 'Or upload a file': 640, 'Scoring takes a few seconds': 640, 'See every word': 760,
  'Plan a session': 600, 'Your week': 1000, 'One day at a time': 640, 'Check in and practice': 860, 'Open your account': 560, 'Settings': 560, 'Report a problem': 1000,
  'Your script is ready': 780, 'Read and edit': 900, 'Not quite right? Regenerate': 860, 'Pick a reading speed': 640, 'Practice one word': 520,
  'Look closer at each part': 760, 'Listen again': 760, 'Practice again': 900, 'Reading speed': 560, 'Change your password': 560, 'Delete your account': 560 };
const wrap = (cls, ...kids) => { const d = document.createElement('div'); d.className = cls; kids.filter(Boolean).forEach(k => d.append(k)); return d; };
const screen = (id, ...kids) => { const d = wrap('screen active', ...kids); d.id = id; return d; };
const pick = (root, sel) => root.querySelector(sel);
/* Sample Weekly Report for the Home slide, drawn by the real Weekly Card code (weekly_card.js) */
const SAMPLE_WEEKLY = {
  week_start: '2026-11-23', week_end: '2026-11-29', basis: 'last_week',
  stats: { sessions: 4, scores: { overall: 78.4 }, change: { overall: 3.2 },
    practice_next: [{ id: 'missed_words', action: 'open_latest_report' }, { id: 'slow_down', action: 'open_practice' }] },
  narrative: {
    summary: 'You practiced 4 times last week, 26 minutes in total, and your average score went up.',
    went_well: 'Accuracy improved the most, up 5 points to 91.',
    needs_work: 'Fluency and pacing needs the most work at 66.',
    practice_next: [{ id: 'missed_words', text: 'Practise habitat, species and migration in Word Coach.' },
      { id: 'slow_down', text: 'Slow down a little: you read at 168 words per minute, above the 130 to 160 target.' }]
  },
  plan: { timezone: 'UTC', items: ['2030-01-07', '2030-01-09', '2030-01-11'].map(date => ({ date, time: '20:00', duration_min: 10, category: 'any' })) }
};
const weeklySample = () => html('<section class="panel weekly-card" id="weeklyCard">' + weeklyCardHtml(SAMPLE_WEEKLY, { static: true }) + '</section>');
/* Home Hero: a picture of the real one (its page-wide glow cannot be copied), with a clear spot over each
   button for the finger. The picture and the spots come from scripts/capture_guide_snapshots.mjs. */
function heroPicture() {
  const shot = JSON.parse(GUIDE_SNAPSHOTS.heroShot || '{"w":900,"h":320,"btns":[]}');
  const box = wrap('g-shot'); box.style.width = shot.w + 'px'; box.style.height = shot.h + 'px';
  box.append(html('<img src="/static/img/guide_home_hero.jpg" alt="" width="' + shot.w + '" height="' + shot.h + '">'));
  let other = 0;
  shot.btns.forEach(b => {
    const s = wrap('g-spot ' + (b.main ? 'g-spot-main' : 'g-spot-other' + (other++ ? '-' + other : '')));
    Object.assign(s.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' });
    box.append(s);
  });
  return box;
}
/* a custom select in a copy: show its next option on the button */
function nextOption(r, id) {
  const sel = pick(r, '#' + id), v = pick(r, '#' + id + 'Btn .v');
  if (!sel || !sel.options.length) return;
  sel.selectedIndex = (sel.selectedIndex + 1) % sel.options.length;
  if (v) v.textContent = sel.options[sel.selectedIndex].textContent;
}
/* the File Chip of the Composer, growing in the same way as renderChatFile in script_studio.js */
function growChip(box, name) {
  box.innerHTML = '<span class="fchip"><span></span><button type="button" class="btn btn-ghost btn-sm iconbtn" style="width:30px;height:30px;min-height:30px"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></span>';
  box.querySelector('.fchip > span').textContent = name;
  if (REDUCED) return;
  const h = box.scrollHeight; box.style.overflow = 'hidden';
  box.animate([{ height: '0px', opacity: 0, transform: 'translateY(6px)' }, { height: h + 'px', opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2, .7, .3, 1)' })
    .onfinish = () => { box.style.overflow = ''; };
}
/* the recorder in a copy: idle, rec (Stop + Pause), paused (Stop + Resume) or done (Discard), with the
   same icons and words as practice.js */
const REC_IC = { stop: '<svg class="rec-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
  pause: '<svg class="rec-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
  play: '<svg class="rec-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>' };
function recState(r, st) {
  const btn = pick(r, '#recBtn'), pause = pick(r, '#recPause'), clear = pick(r, '#recClear'), on = st === 'rec' || st === 'paused';
  clearInterval(r._iv);
  btn.innerHTML = on ? REC_IC.stop + 'Stop recording' : 'Start recording';
  pause.hidden = !on; clear.hidden = on;
  pause.innerHTML = st === 'paused' ? REC_IC.play + 'Resume' : REC_IC.pause + 'Pause';
  clear.disabled = st !== 'done';
  if (st === 'rec') {
    r._t = r._t || 0;
    r._iv = setInterval(() => { r._t++; pick(r, '#recTimer').textContent = '00:' + String(Math.floor(r._t / 4)).padStart(2, '0');
      $$('.lvl i', r).forEach(i => { i.style.height = (4 + Math.random() * 22) + 'px'; i.style.background = 'var(--record)'; }); }, 250);
  }
  if (st === 'idle') r._t = 0;
  if (st !== 'rec') $$('.lvl i', r).forEach(i => { i.style.height = ''; });
}
function typeInto(el, text, ms) {
  return (async () => { el.value = ''; el.textContent = ''; for (const ch of text) { if ('value' in el) el.value += ch; else el.textContent += ch; await sleep(ms); } })();
}

const FEATURES = [
  { id: 'gHome', name: 'Home', icon: '<path d="M4 11l8-7 8 7M6 10v9h12v-9"/>', line: 'Your progress at a glance.', slides: [
    { title: 'Your next step', text: 'Home greets you with how often you practiced and one button for the area that needs work most.',
      build: r => r.append(heroPicture()),
      steps: [{ at: '.g-spot-main', tap: true, wait: 1400 }, { at: '.g-spot-other', tap: true, wait: 1400 }] },
    { title: 'Today\'s practice', text: 'Sessions planned in Schedule for today show here, with a countdown.',
      build: r => r.append(screen('screenHome', SNAP.today)),
      steps: [{ at: '.sch-today', wait: 1800 }, { at: '.sch-today .btn, .sch-today button', tap: true, wait: 1500 }] },
    { title: 'Your weekly report', text: 'Every Monday a short report of last week: what went well, what to practise next and a plan you can add to Schedule.',
      build: r => r.append(screen('screenHome', wrap('home-data', wrap('home-progress', SNAP.latest, weeklySample())))),
      steps: [{ at: '.bigscore', wait: 1100 }, { at: '.wk-score', wait: 1300 }, { at: '.wk-next .btn', tap: true, wait: 1300 }, { at: '.wk-add', tap: true, wait: 1500 }] },
    { title: 'All your charts', text: 'View charts, next to History, opens every chart. Each one can also show its numbers as a plain table.',
      build: r => r.append(screen('screenHome', wrap('home-data', wrap('chart-grid g-one', SNAP.wpmBox)))),
      reset: r => { const d = pick(r, 'details'); if (d) d.open = false; },
      steps: [{ at: 'details summary', tap: true, run: r => { pick(r, 'details').open = true; }, wait: 2200 }, { at: 'details summary', tap: true, run: r => { pick(r, 'details').open = false; }, wait: 900 }] },
    { title: 'History', text: 'Every session is kept. Open its report again, or delete it.',
      build: r => { const h = SNAP.hist.cloneNode(true); $$('#historyBody tr', h).slice(4).forEach(x => x.remove()); r.append(screen('screenHome', wrap('home-data', h))); },
      reset: r => { const tr = pick(r, '#historyBody tr'); if (tr) tr.classList.remove('g-gone'); },
      steps: [{ at: '#historyBody tr [data-open]', tap: true, wait: 1100 }, { at: '#historyBody tr [data-del]', tap: true, run: r => pick(r, '#historyBody tr').classList.add('g-gone'), wait: 1800 }] },
    { title: 'Report a problem', text: 'The flag in the corner sends a message straight to the team.',
      build: r => { const h = SNAP.hist.cloneNode(true); $$('#historyBody tr', h).slice(2).forEach(x => x.remove()); const box = wrap('g-pop', SNAP.fbBox); r.append(screen('screenHome', wrap('home-data', h)), box); },
      reset: r => { pick(r, '.g-pop').classList.remove('on'); pick(r, 'textarea').value = ''; },
      steps: [{ at: '#histFbBtn', tap: true, run: r => pick(r, '.g-pop').classList.add('on'), wait: 700 },
        { at: '.g-pop textarea', tap: true, run: r => typeInto(pick(r, '.g-pop textarea'), 'The Delete button did nothing the first time.', 35), wait: 2200 },
        { at: '.g-pop .btn-primary', tap: true, run: r => pick(r, '.g-pop').classList.remove('on'), wait: 1200 }] }
  ] },

  { id: 'gScript', name: 'Script', icon: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5"/>', line: 'Write a script with the assistant.', slides: [
    { title: 'Chat with the assistant', text: 'Say what your talk is about. The assistant writes a script and changes it when you ask.',
      build: r => { const feed = wrap('chat g-chat', SNAP.chatRow); feed.id = 'chatFeed'; r.append(screen('screenScriptStudio', wrap('studio', feed, SNAP.composer))); },
      reset: r => { $$('.g-new', r).forEach(x => x.remove()); pick(r, '#composerInput').value = ''; },
      steps: [{ at: '#composerInput', tap: true, run: r => typeInto(pick(r, '#composerInput'), 'Opening a tech meetup, 5 minutes', 40), wait: 1700 },
        { at: '#composerSend', tap: true, run: r => {
          const me = SNAP.chatRow.cloneNode(true); me.className = 'msg-row me g-new'; const b = pick(me, '.bubble'); b.className = 'bubble me'; b.textContent = 'Opening a tech meetup, 5 minutes';
          pick(me, '.msg-av').className = 'avatar msg-av'; pick(me, '.msg-av').textContent = 'M';
          const ai = SNAP.chatRow.cloneNode(true); ai.classList.add('g-new'); const p = pick(ai, '.bubble p') || pick(ai, '.bubble'); p.textContent = 'Here is a draft: "Good evening, everyone, and welcome to our very first tech meetup…" Want it more formal?';
          pick(r, '#chatFeed').append(me); setTimeout(() => pick(r, '#chatFeed').append(ai), 700); pick(r, '#composerInput').value = ''; }, wait: 2600 }] },
    { title: 'Topic and length', text: 'Pick a topic and how long the talk should be. Topics match the template library.',
      build: r => r.append(screen('screenScriptStudio', wrap('studio', SNAP.composer))),
      steps: [{ at: '#composerTopicBtn', tap: true, run: r => nextOption(r, 'composerTopic'), wait: 1300 },
        { at: '#composerDurationBtn', tap: true, run: r => nextOption(r, 'composerDuration'), wait: 1300 }] },
    { title: 'Use your own material', text: 'Attach a PDF, Markdown or text file. The script is built from it, with sources.',
      build: r => r.append(screen('screenScriptStudio', wrap('studio', SNAP.composer))),
      reset: r => { pick(r, '#composerFile').innerHTML = ''; },
      steps: [{ at: '#attachBtn', tap: true, run: r => growChip(pick(r, '#composerFile'), 'meetup_notes.pdf'), wait: 2200 }] },
    { title: 'Your script is ready', text: 'The script comes as a file card. Open it, practice with it, save it, copy it or download it.',
      build: r => { const feed = wrap('chat g-chat', SNAP.scriptBubble); feed.id = 'chatFeed'; r.append(screen('screenScriptStudio', wrap('studio', feed))); },
      steps: [{ at: '.fcard', tap: true, wait: 1300 }, { at: '.bubble button.btn-primary, .bubble [data-a="practice"]', wait: 1200 }, { at: '.bubble [data-a="save"], .bubble button:nth-of-type(2)', wait: 1200 }] },
    { title: 'Read and edit', text: 'The Script Reader shows the whole script. Edit changes its name and text. The menu button has Save, Copy, Download and Practice.',
      build: r => r.append(wrap('g-modal g-reader-box', SNAP.reader)),
      reset: r => { const m = pick(r, '#mrMenu'); if (m) m.classList.remove('open'); },
      steps: [{ at: '#mrEdit', tap: true, wait: 1200 }, { at: '#mrMoreButton', tap: true, run: r => pick(r, '#mrMenu').classList.add('open'), wait: 1800 }] },
    { title: 'Not quite right? Regenerate', text: 'Once there is a script, Send becomes Regenerate. Say what to change and you get a new version.',
      build: r => { const c = SNAP.composer; const old = pick(c, '#composerSend'); if (old && SNAP.sendBtn) old.replaceWith(SNAP.sendBtn); r.append(screen('screenScriptStudio', wrap('studio', c))); },
      reset: r => { pick(r, '#composerInput').value = ''; },
      steps: [{ at: '#composerInput', tap: true, run: r => typeInto(pick(r, '#composerInput'), 'Make it more formal and shorter', 40), wait: 1500 }, { at: '#composerSend', tap: true, wait: 1600 }] },
    { title: 'Saved scripts', text: 'Save a script you like. It waits for you in Practice under My script.',
      build: r => r.append(screen('screenScriptStudio', wrap('studio g-saved', SNAP.savedMenu))),
      steps: [{ at: '.saved-list li:nth-child(1)', wait: 1200 }, { at: '.saved-list li:nth-child(2)', wait: 1200 }, { at: '.saved-head .pill', wait: 1400 }] }
  ] },

  { id: 'gPractice', name: 'Practice', icon: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>', line: 'Read aloud, get scored, fix mistakes.', slides: [
    { title: 'Choose what to read', text: 'Your saved scripts, a sample, or text you type yourself.',
      build: r => { const p = SNAP.pStep1.cloneNode(true); const own = pick(p, '#pickerOwnPane'); if (own) own.remove(); r.append(screen('screenPractice', wrap('panel', p))); },
      reset: r => { const tabs = $$('.seg button', r); tabs.forEach((b, i) => b.setAttribute('aria-selected', String(i === 0))); $$('.saved-item', r).forEach(x => x.classList.remove('is-on'));
        const pv = pick(r, '#minePreview'); if (pv) { if (pv._orig == null) pv._orig = pv.innerHTML; pv.innerHTML = pv._orig; } const t = pick(r, '#mineTitle'); if (t) t.textContent = ''; const u = pick(r, '#useScript'); if (u) u.disabled = true; },
      steps: [{ at: '.seg button:nth-child(2)', tap: true, run: r => $$('.seg button', r).forEach((b, i) => b.setAttribute('aria-selected', String(i === 1))), wait: 900 },
        { at: '.seg button:nth-child(1)', tap: true, run: r => $$('.seg button', r).forEach((b, i) => b.setAttribute('aria-selected', String(i === 0))), wait: 900 },
        { at: '.saved-item', tap: true, run: r => { pick(r, '.saved-item').classList.add('is-on'); const t = pick(r, '#mineTitle'); if (t) t.textContent = 'Opening a tech meetup';
          pick(r, '#minePreview').innerHTML = '<p class="para g-new">Good evening, everyone, and welcome to our very first tech meetup. Tonight we will hear three short talks about building with AI.</p><p class="para g-new">Please find a seat, grab a drink, and say hello to the person next to you.</p>'; const u = pick(r, '#useScript'); if (u) u.disabled = false; }, wait: 1300 },
        { at: '#useScript', tap: true, wait: 1500 }] },
    { title: 'Read with the highlight', text: 'The highlight moves at your chosen speed, so you keep a steady pace.',
      build: r => r.append(screen('screenPractice', wrap('panel', wrap('reader reader-wide following g-reader', html('<p class="para"><span class="sent">Good evening, everyone, and welcome to our very first tech meetup.</span> <span class="sent">Tonight we will hear three short talks about building with AI.</span> <span class="sent">Please find a seat and say hello to the person next to you.</span></p>'))))),
      reset: r => $$('.sent', r).forEach(s => s.classList.remove('cur', 'done')),
      steps: [0, 1, 2].map(i => ({ at: '.sent:nth-child(' + (i + 1) + ')', run: r => $$('.sent', r).forEach((s, j) => { s.classList.toggle('done', j < i); s.classList.toggle('cur', j === i); }), wait: 1700 })) },
    { title: 'Pick a reading speed', text: 'Move the slider to set how fast the highlight moves, in words per minute. It does not change your score.',
      build: r => r.append(screen('screenPractice', wrap('panel', wrap('prwork', SNAP.pStep2)))),
      reset: r => { const s = pick(r, 'input[type="range"]'); if (s) { if (s._orig == null) s._orig = s.value; s.value = s._orig; } },
      steps: [{ at: 'input[type="range"]', tap: true, run: r => { const s = pick(r, 'input[type="range"]'); s.value = String(+s.value + 25); }, wait: 1600 }] },
    { title: 'Record your voice', text: 'Press Record and read. Pause or start again any time.',
      build: r => r.append(screen('screenPractice', wrap('panel', wrap('prwork', SNAP.pStep2)))),
      reset: r => { recState(r, 'idle'); pick(r, '#recTimer').textContent = '00:00'; $$('.lvl i', r).forEach(i => { i.style.height = ''; }); },
      steps: [{ at: '#recBtn', tap: true, run: r => recState(r, 'rec'), wait: 2600 },
        { at: '#recPause', tap: true, run: r => recState(r, 'paused'), wait: 1500 },
        { at: '#recPause', tap: true, run: r => recState(r, 'rec'), wait: 1800 },
        { at: '#recBtn', tap: true, run: r => recState(r, 'done'), wait: 1500 }] },
    { title: 'Or upload a file', text: 'Already have a recording? Upload it instead.',
      build: r => { const p = SNAP.pStep2.cloneNode(true); r.append(screen('screenPractice', wrap('panel', wrap('prwork', p)))); },
      reset: r => { $$('.seg button', r).forEach((b, i) => b.setAttribute('aria-selected', String(i === 0))); pick(r, '#voiceRecordPane').classList.remove('pane-off'); pick(r, '#voiceUploadPane').classList.add('pane-off'); },
      steps: [{ at: '#voiceUploadTab', tap: true, run: r => { $$('.seg button', r).forEach((b, i) => b.setAttribute('aria-selected', String(i === 1))); pick(r, '#voiceRecordPane').classList.add('pane-off'); pick(r, '#voiceUploadPane').classList.remove('pane-off'); }, wait: 1200 }, { at: '#dropBtn', wait: 1800 }] },
    { title: 'Scoring takes a few seconds', text: 'You see each step. After 5 seconds you can keep using the app while it finishes.',
      build: r => r.append(wrap('g-modal', SNAP.evalBox)),
      reset: r => { const st = $$('.ev-step', r); st.forEach(s => s.setAttribute('data-state', 'pending')); pick(r, '.ev-fill').style.width = '0%'; pick(r, '#evPercent').textContent = '0%'; },
      steps: [{ at: '.ev-track', run: r => new Promise(done => { let p = 0; const st = $$('.ev-step', r); const iv = setInterval(() => { p += 2; pick(r, '.ev-fill').style.width = p + '%'; pick(r, '#evPercent').textContent = p + '%'; const k = Math.min(st.length - 1, Math.floor(p / (100 / st.length))); st.forEach((s, j) => s.setAttribute('data-state', j < k ? 'done' : j === k ? 'active' : 'pending')); if (p >= 100) { clearInterval(iv); st.forEach(s => s.setAttribute('data-state', 'done')); done(); } }, 60); }), wait: 1500 }] },
    { title: 'Your report', text: 'The top of the report sums up how it went.',
      build: r => r.append(screen('screenReport', SNAP.overview)),
      steps: [{ at: '.ov-verdict', say: 'Verdict: how the whole talk went, in one line.', wait: 2200 },
        { at: '.ov-coach', say: 'Assistant: a short note on your scores and one next step.', wait: 2600 },
        { at: '.ov-card.good', say: 'Strongest: the part you did best.', wait: 2000 },
        { at: '.ov-card.warn', say: 'Improve: the part with the lowest score.', wait: 2000 },
        { at: '.ov-card.focus', say: 'Focus next: one thing to change in your next try.', wait: 2400 }] },
    { title: 'See every word', text: 'Red: wrong. Amber: almost right. Struck out: missed. Tap a word to practice it again.',
      build: r => r.append(screen('screenReport', SNAP.transcript)),
      steps: [{ at: '.w-wrong', tap: true, wait: 1500 }, { at: '.w-near', tap: true, wait: 1500 }, { at: '.w-missing', wait: 1300 }, { at: '.fillerchip', wait: 1300 }] },
    { title: 'Practice one word', text: 'Word Coach shows what the app heard. Hear the word, record yourself, and try again. Your score does not change.',
      build: r => r.append(wrap('g-modal g-coach', SNAP.coach)),
      steps: [{ at: '#wordCoach .btn', tap: true, wait: 1300 }, { at: '#wordCoach .btn:nth-of-type(2)', tap: true, wait: 1300 }] },
    { title: 'Key numbers', text: 'Words per minute, pauses, fillers and pitch range, compared with your own baseline.',
      build: r => r.append(screen('screenReport', wrap('rep-aside g-two', SNAP.keyNumbers, SNAP.scoreCard))),
      steps: [{ at: '#repKeyNumbers', wait: 1600 }, { at: '#repScoreCard button, #repScoreCard .btn', tap: true, wait: 1600 }] },
    { title: 'Look closer at each part', text: 'View details opens one tab for each part: what was measured, the target and your result.',
      build: r => r.append(wrap('g-modal g-tall', SNAP.detail)),
      steps: [{ at: '#mpartTabA', tap: true, wait: 1000 }, { at: '#mpartBody table, #mpartBody', wait: 1600 }, { at: '#mpartTabF', tap: true, wait: 1000 }] },
    { title: 'Listen again', text: 'Play your recording back. The loudness chart shows where your voice got loud or soft.',
      build: r => r.append(screen('screenReport', wrap('g-one', SNAP.player, SNAP.volBox))),
      steps: [{ at: '#playBtn', tap: true, wait: 1300 }, { at: '#seek', wait: 1200 }, { at: '.chartbox svg, .chartbox .chart', wait: 1600 }] }
  ] },

  { id: 'gSchedule', name: 'Schedule', icon: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18"/>', line: 'Plan practice and get reminders.', slides: [
    { title: 'Your month', text: 'Every planned session on a calendar. Switch to a week view, or jump to another month.',
      build: r => r.append(screen('screenSchedule', wrap('panel g-sch', SNAP.schToolbar, SNAP.schLegend, SNAP.schWeekdays, SNAP.schGrid))),
      steps: [{ at: '#schNext', tap: true, wait: 900 }, { at: '#schPrev', tap: true, wait: 900 }, { at: '#schGrid .sch-today, #schGrid [aria-current], #schGrid > *:nth-child(18)', tap: true, wait: 1500 }] },
    { title: 'Your week', text: 'Week view shows each day\'s sessions with their time and length. Press + to add one.',
      build: r => r.append(screen('screenSchedule', wrap('panel g-sch', SNAP.schWeek))),
      steps: [{ at: '#schWeek .sch-week-day:nth-child(2), #schWeek > *:nth-child(2)', wait: 1500 }, { at: '#schWeek button[aria-label*="Add" i], #schWeek .sch-week-add', tap: true, wait: 1400 }] },
    { title: 'One day at a time', text: 'Tap a day to see its sessions, the script for each, and when the reminder email is sent.',
      build: r => r.append(wrap('g-modal', SNAP.schDrawer)),
      steps: [{ at: '#schDayList > *:first-child', wait: 1600 }, { at: '#schDayList button', tap: true, wait: 1400 }] },
    { title: 'Plan a session', text: 'Choose the day, time, length, topic and script. Make it repeat on the days you want.',
      build: r => r.append(wrap('g-modal g-tall', SNAP.schForm)),
      steps: [{ at: '#schDatePicker', tap: true, wait: 1000 }, { at: '#schTimePicker', tap: true, wait: 1000 }, { at: '#schLengthBtn', tap: true, wait: 1000 }, { at: '#schCategoryBtn', tap: true, wait: 1000 }, { at: '#schScript', tap: true, wait: 1400 }] }
  ] },

  { id: 'gProfile', name: 'Profile & Settings', icon: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>', line: 'Your details, voice baseline and app settings.', slides: [
    { title: 'Open your account', text: 'Your name at the top right opens Profile, Settings and Log out.',
      build: r => { const acct = wrap('acct g-acct', SNAP.userBtn, SNAP.userMenu); r.append(wrap('top g-top', wrap('top-in', acct))); },
      reset: r => pick(r, '#userMenu').classList.remove('g-open'),
      steps: [{ at: '#userBtn', run: r => pick(r, '#userMenu').classList.add('g-open'), wait: 900 }, { at: '#userMenu [data-act="profile"]', wait: 900 }, { at: '#userMenu [data-act="settings"]', wait: 1200 }] },
    { title: 'Your profile', text: 'Name, photo, age and the accent you aim for.',
      build: r => r.append(screen('screenProfile', SNAP.profileCard)),
      steps: [{ at: '.avatar', wait: 1100 }, { at: '#avChange', tap: true, wait: 1300 }] },
    { title: 'Your voice baseline', text: 'A 30-second reading of your normal voice. Every score is compared with it. Record it again any time.',
      build: r => r.append(screen('screenProfile', SNAP.profileCard)),
      steps: [{ at: '.profile-card button:not(#avChange):not(#avRemove)', tap: true, wait: 1600 }] },
    { title: 'Settings', text: 'Microphone permission, audio device, reading speed, password and account deletion, in one window.',
      build: r => r.append(wrap('g-modal', wrap('box settings-box', wrap('settings-track', SNAP.settings)))),
      steps: [{ at: '[data-settings="permissions"]', tap: true, wait: 900 }, { at: '[data-settings="audio"]', tap: true, wait: 900 }, { at: '[data-settings="speed"]', tap: true, wait: 900 }, { at: '[data-settings="password"]', tap: true, wait: 900 }, { at: '[data-settings="delete"]', wait: 1200 }] },
    { title: 'Reading speed', text: 'Set the lowest and highest speed of the slider in Practice, or let the app set it for you.',
      build: r => r.append(wrap('g-modal', wrap('box settings-box', wrap('settings-track', wrap('settings-pane settings-detail', SNAP.setSpeed))))),
      steps: [{ at: 'input', tap: true, wait: 1300 }, { at: 'input[type="checkbox"], .switch', tap: true, wait: 1300 }] },
    { title: 'Change your password', text: 'Type your current password and a new one. Forgot it? Get a code by email instead.',
      build: r => r.append(wrap('g-modal', wrap('box settings-box', wrap('settings-track', wrap('settings-pane settings-detail', SNAP.setPassword))))),
      steps: [{ at: 'input[type="password"]', tap: true, wait: 1100 }, { at: '#mpForgot', wait: 1400 }] },
    { title: 'Delete your account', text: 'Type your password to confirm. Your sessions, scripts and recordings are deleted for good.',
      build: r => r.append(wrap('g-modal', wrap('box settings-box', wrap('settings-track', wrap('settings-pane settings-detail', SNAP.setDelete))))),
      steps: [{ at: 'input[type="password"]', tap: true, wait: 1200 }, { at: '.btn-danger, .actions .btn:last-child', wait: 1400 }] }
  ] }
];

/* The part of a copy that can be seen, in the copy's own (unscaled) pixels: the union of every element that
   has text, a picture, a control, a background or a border. Popups that are faded out still count, so the
   room they need when they show is kept. */
const SEEN_TAGS = new Set(['IMG', 'svg', 'CANVAS', 'BUTTON', 'INPUT', 'TEXTAREA', 'SELECT']);
function seenBox(root) {
  const rr = root.getBoundingClientRect(), k = rr.width / (root.offsetWidth || 1) || 1;
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  root.querySelectorAll('*').forEach(e => {
    const cs = getComputedStyle(e);
    if (cs.visibility === 'hidden') return;
    const shut = e.closest('details:not([open])');   // a closed "View as table" keeps only its summary
    if (shut && !e.closest('summary')) return;
    const seen = SEEN_TAGS.has(e.tagName) || [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())
      || cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.backgroundImage !== 'none' || parseFloat(cs.borderTopWidth) > 0;
    if (!seen) return;
    let { left: ql, top: qt, right: qr, bottom: qb } = e.getBoundingClientRect();
    // a part that a parent cuts off (overflow hidden, like the glow in the Home Hero) only counts where it shows
    for (let p = e.parentElement; p && p !== root; p = p.parentElement) {
      if (getComputedStyle(p).overflow === 'visible') continue;
      const c = p.getBoundingClientRect();
      ql = Math.max(ql, c.left); qt = Math.max(qt, c.top); qr = Math.min(qr, c.right); qb = Math.min(qb, c.bottom);
    }
    if (qr - ql < 2 || qb - qt < 2) return;
    l = Math.min(l, ql); t = Math.min(t, qt); r = Math.max(r, qr); b = Math.max(b, qb);
  });
  if (l === Infinity) return { x: 0, y: 0, w: root.offsetWidth || 1, h: root.offsetHeight || 1 };
  return { x: (l - rr.left) / k, y: (t - rr.top) / k, w: (r - l) / k, h: (b - t) / k };
}

/* ---------- 3. Carousel ---------- */
const FINGER = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M12 3.5a2 2 0 0 1 4 0V14l1.2-.6a2 2 0 0 1 2.5.6l.3.4 1.2-.5a2 2 0 0 1 2.4.9l.4.6 1-.3a2 2 0 0 1 2.5 1.9V22a8 8 0 0 1-8 8h-2.2a8 8 0 0 1-6.4-3.2L6.5 21a2 2 0 0 1 3.1-2.5L12 21z"/></svg>';

function buildFeature(f, host) {
  const sec = html('<section class="panel g-feat" id="' + f.id + '" aria-labelledby="' + f.id + 'H">' +
    '<header class="g-feat-head"><span class="g-ico"><svg viewBox="0 0 24 24" aria-hidden="true">' + f.icon + '</svg></span><div><h2 id="' + f.id + 'H">' + f.name + '</h2><p class="note">' + f.line + '</p></div><span class="g-count num" aria-live="polite"></span></header>' +
    '<div class="g-car" tabindex="0" role="region" aria-roledescription="carousel" aria-label="' + f.name + ' guide">' +
    '<div class="g-viewport"><div class="g-track"></div></div>' +
    '<div class="g-bar" aria-hidden="true"><span class="g-thumb"></span></div></div>' +
    // the arrows sit on both sides of the dots, under the slide
    '<div class="g-pager"><button class="g-arrow prev" type="button" aria-label="Previous page"><svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg></button>' +
    '<div class="g-dots" role="tablist" aria-label="' + f.name + ' pages"></div>' +
    '<button class="g-arrow next" type="button" aria-label="Next page"><svg viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/></svg></button></div></section>');
  host.append(sec);
  const track = pick(sec, '.g-track'), dots = pick(sec, '.g-dots');
  const slides = f.slides.map((sl, i) => {
    const el = html('<div class="g-slide" role="group" aria-roledescription="page" aria-label="' + (i + 1) + ' of ' + f.slides.length + '">' +
      '<div class="g-stage"><div class="g-fit"></div><span class="g-finger">' + FINGER + '</span></div>' +
      '<div class="g-cap"><h3>' + sl.title + '</h3><p>' + sl.text + '</p>' + ((sl.steps || []).some(x => x.say) ? '<p class="g-say" aria-live="polite"></p>' : '') + '</div></div>');
    track.append(el);
    const fit = pick(el, '.g-fit'), sh = fit.attachShadow({ mode: 'open' });
    sh.adoptedStyleSheets = [appSheet()];
    // phones: the copy is laid out at a phone's width, so it shows the phone layout the user really sees
    const root = document.createElement('div'); root.className = 'g-root'; root.style.width = (matchMedia('(max-width: 720px)').matches ? PHONE_W : sl.w || WIDTHS[sl.title] || W) + 'px'; sh.append(root);
    try { sl.build(root); } catch (e) { console.warn('guide slide', f.id, i, e); }
    $$('[tabindex], button, a, input, select, textarea', root).forEach(x => x.setAttribute('tabindex', '-1'));
    root.inert = true;
    dots.append(html('<button type="button" role="tab" aria-label="Page ' + (i + 1) + ': ' + sl.title + '"><span></span></button>'));
    return { el, root, fit, sl };
  });
  const car = { sec, track, slides, i: 0, run: 0 };
  /* scale the copy to fit the stage (both width and height) and centre what can be seen, not the copy's box:
     the box can hold empty padding or a popup that hangs below it */
  const fitOne = s => {
    const st = pick(s.el, '.g-stage'), w = st.clientWidth, h = st.clientHeight - 36;
    if (!w || !h) return;
    const box = seenBox(s.root);
    const k = Math.min((w - 24) / box.w, h / box.h, 1);
    s.fit.style.setProperty('--k', k);
    s.fit.style.left = ((w - box.w * k) / 2 - box.x * k) + 'px';
    s.fit.style.top = (18 + (h - box.h * k) / 2 - box.y * k) + 'px';
  };
  const fitAll = () => slides.forEach(fitOne);
  new ResizeObserver(fitAll).observe(sec);
  const rootWatch = new ResizeObserver(es => es.forEach(e => { const s = slides.find(x => x.root === e.target); if (s) fitOne(s); }));
  slides.forEach(s => rootWatch.observe(s.root));   // fonts, charts or new chat rows change the copy's size
  setTimeout(fitAll, 50);
  if (document.fonts) document.fonts.ready.then(fitAll);
  const go = (n, user) => {
    n = Math.max(0, Math.min(slides.length - 1, n));
    car.i = n; track.style.transform = 'translateX(' + (-100 * n) + '%)';
    $$('.g-dots button', sec).forEach((d, j) => d.setAttribute('aria-selected', String(j === n)));
    pick(sec, '.g-count').textContent = (n + 1) + ' / ' + slides.length;
    pick(sec, '.prev').disabled = n === 0; pick(sec, '.next').disabled = n === slides.length - 1;
    pick(sec, '.g-thumb').style.left = (slides.length > 1 ? n / (slides.length - 1) : 0) * (100 - 100 / slides.length) + '%';
    pick(sec, '.g-thumb').style.width = (100 / slides.length) + '%';
    play(car);
  };
  car.go = go; car.fitAll = fitAll;
  $$('.g-dots button', sec).forEach((d, j) => d.addEventListener('click', () => go(j, true)));
  pick(sec, '.prev').addEventListener('click', () => go(car.i - 1, true));
  pick(sec, '.next').addEventListener('click', () => go(car.i + 1, true));
  pick(sec, '.g-car').addEventListener('keydown', e => { if (e.key === 'ArrowLeft') go(car.i - 1); if (e.key === 'ArrowRight') go(car.i + 1); });
  /* horizontal wheel or trackpad swipe while the pointer is over the guide */
  let wheelAt = 0;
  pick(sec, '.g-car').addEventListener('wheel', e => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || Math.abs(e.deltaX) < 12) return;
    e.preventDefault(); if (Date.now() - wheelAt < 450) return; wheelAt = Date.now(); go(car.i + (e.deltaX > 0 ? 1 : -1));
  }, { passive: false });
  /* the slider bar under the pages: drag its thumb (or click the bar) to move between pages */
  const bar = pick(sec, '.g-bar');
  const fromX = x => { const r = bar.getBoundingClientRect(); return Math.round(Math.max(0, Math.min(1, (x - r.left) / r.width)) * (slides.length - 1)); };
  bar.addEventListener('pointerdown', e => { bar.setPointerCapture(e.pointerId); go(fromX(e.clientX)); const mv = ev => { const n = fromX(ev.clientX); if (n !== car.i) go(n); }; bar.addEventListener('pointermove', mv); bar.addEventListener('pointerup', () => bar.removeEventListener('pointermove', mv), { once: true }); });
  /* drag the page itself */
  const vp = pick(sec, '.g-viewport'); let sx = null;
  vp.addEventListener('pointerdown', e => { sx = e.clientX; });
  vp.addEventListener('pointerup', e => { if (sx !== null && Math.abs(e.clientX - sx) > 50) go(car.i + (e.clientX < sx ? 1 : -1)); sx = null; });
  go(0);
  return car;
}

/* The finger plays the active slide's steps in a loop, only while its carousel is on screen */
async function play(car) {
  const id = ++car.run, s = car.slides[car.i], finger = pick(s.el, '.g-finger'), stage = pick(s.el, '.g-stage');
  const alive = () => car.run === id && car.visible && $('#screenGuide').classList.contains('active') && !$('#screenGuide').classList.contains('g-flying');   // still while the paper flies in
  await sleep(500);
  while (car.run === id) {
    if (!alive()) { await sleep(400); continue; }
    if (s.sl.reset) try { s.sl.reset(s.root); } catch (e) { /* demo only */ }
    const say = pick(s.el, '.g-say');
    for (const st of s.sl.steps || []) {
      if (!alive()) break;
      // the first match that is on screen: a hidden one (a closed arrow, a hidden field) sends the finger to the corner
      const t = [...s.root.querySelectorAll(st.at)].find(e => e.getClientRects().length && e.getBoundingClientRect().width > 1), sr = stage.getBoundingClientRect();
      if (t) {
        const r = t.getBoundingClientRect();
        const x = Math.min(sr.width - 30, Math.max(6, r.left - sr.left + Math.min(r.width / 2, 60))), y = Math.min(sr.height - 34, Math.max(6, r.top - sr.top + r.height / 2));
        finger.classList.add('on'); finger.style.transform = 'translate(' + x + 'px,' + y + 'px)';
        await sleep(REDUCED ? 0 : 750);
        if (car.run !== id) break;
        if (st.tap) { finger.classList.remove('tap'); void finger.offsetWidth; finger.classList.add('tap'); t.classList.add('g-hit'); setTimeout(() => t.classList.remove('g-hit'), 600); await sleep(220); }
        else { t.classList.add('g-look'); setTimeout(() => t.classList.remove('g-look'), st.wait || 1200); }
      }
      if (say) say.textContent = st.say || '';
      if (st.run) try { await st.run(s.root); } catch (e) { /* demo only */ }
      await sleep(st.wait || 1200);
    }
    finger.classList.remove('on');
    await sleep(1100);
  }
}

/* Styles used inside the copies (shadow root) */
const LOCAL_CSS = `
.g-root { width: ${W}px; padding: 4px; color: var(--ink); transform: scale(var(--k, .5)); transform-origin: 0 0; position: relative; font-family: var(--sans); }
.g-root .screen { display: block !important; }
.g-root .g-hit { outline: 3px solid #F59E0B !important; outline-offset: 3px; border-radius: 10px; transition: outline-color .3s; }
.g-root .g-look { outline: 3px dashed rgba(245,158,11,.85) !important; outline-offset: 4px; border-radius: 10px; }
.g-root .g-hero { min-height: 0 !important; height: auto !important; padding: 56px 0 40px !important; border-radius: 14px; overflow: hidden; }
.g-root .g-hero .hero-in { opacity: 1 !important; filter: none !important; }
.g-root .g-hero .hero-mic, .g-root .g-hero .hero-more { display: none !important; }
.g-root .g-two { display: grid; grid-template-columns: 1fr 1.3fr; gap: 16px; align-items: start; }
.g-root .g-one { display: block; max-width: 640px; margin: 0 auto; }
.g-root #historyBody tr { transition: opacity .4s, transform .4s; }
.g-root #historyBody tr.g-gone { opacity: 0; transform: translateX(40px); }
.g-root .g-pop { position: absolute; left: 50%; top: 24px; width: 560px; margin-left: -280px; opacity: 0; transform: translateY(24px); transition: opacity .35s, transform .35s; pointer-events: none; }
.g-root .g-pop.on { opacity: 1; transform: none; }
.g-root .g-pop .box, .g-root .g-modal .box { position: static; transform: none; opacity: 1; margin: 0 auto; max-height: none; box-shadow: 0 24px 60px rgba(0,0,0,.35); }
.g-root .g-modal { padding: 24px 0; }
.g-root .g-modal .box { max-width: 620px; }
.g-root .g-tall .box { max-width: 560px; }
.g-root .g-chat { height: auto !important; max-height: none !important; overflow: visible !important; padding: 8px 0 16px; }
.g-root .g-new { animation: gIn .45s cubic-bezier(.2,.8,.2,1); }
@keyframes gIn { from { opacity: 0; transform: translateY(12px); } }
.g-root .g-file { display: inline-flex; gap: 10px; align-items: center; padding: 10px 14px; margin-bottom: 10px; animation: gIn .45s; }
.g-root .g-file svg { width: 22px; height: 22px; fill: none; stroke: var(--accent); stroke-width: 2; }
.g-root .g-file span { display: flex; flex-direction: column; } .g-root .g-file small { color: var(--muted); }
.g-root .g-saved .studio-saved-menu { position: static !important; display: block !important; max-width: 520px; margin: 10px auto; box-shadow: 0 24px 60px rgba(0,0,0,.35); }
.g-root .g-reader { font-size: 26px; }
.g-root .sent { transition: background .5s, color .5s, box-shadow .5s; border-radius: 4px; }
.g-root .g-top { position: static; border-radius: 14px; padding: 0 20px; }
.g-root .g-top .top-in { justify-content: flex-end; }
.g-root .g-acct { position: relative; }
.g-root .g-acct #userBtn { display: inline-flex !important; }
.g-root .g-acct #userMenu { display: block !important; opacity: 0; transform: translateY(-8px); transition: opacity .3s, transform .3s; }
.g-root .g-acct #userMenu.g-open { opacity: 1; transform: none; }
.g-root .g-sch { padding: 18px; display: block; height: auto; }
.g-root #schGrid { grid-template-rows: none !important; height: auto !important; }
.g-root #schGrid .sch-day { min-height: 74px !important; height: auto !important; }
.g-root #schGrid .sch-cell { container-type: normal !important; contain: none !important; height: auto !important; min-height: 74px; }
.g-root .g-top { padding: 14px 24px 240px; }
.g-root .g-acct { padding-bottom: 0; display: inline-block; }
.g-root .studio { height: auto !important; min-height: 0 !important; max-height: none !important; display: block !important; }
.g-root .studio .composer { position: static !important; margin: 0 !important; }
.g-root .g-tall .box { max-height: 620px; overflow: hidden; -webkit-mask-image: linear-gradient(#000 85%, transparent); mask-image: linear-gradient(#000 85%, transparent); }
.g-root #settingsList { display: block; }
.g-root .settings-box { overflow: visible; height: auto; }
.g-root .settings-track { display: block; transform: none !important; }
.g-root .settings-detail section { display: flex !important; }
.g-root .g-shot { position: relative; margin: 0 auto; border-radius: 14px; overflow: hidden; box-shadow: 0 24px 60px rgba(0,0,0,.35); }
.g-root .g-shot img { display: block; width: 100%; height: 100%; }
.g-root .g-spot { position: absolute; border-radius: 10px; }
.g-root .g-coach #wordCoach { position: static !important; display: block !important; margin: 0 auto; width: max-content; }
.g-root .g-reader-box .box { max-width: 820px; max-height: 560px; overflow: hidden; -webkit-mask-image: linear-gradient(#000 85%, transparent); mask-image: linear-gradient(#000 85%, transparent); }
.g-root .g-head { padding: 18px 24px; }
.g-root #mrMenu { display: none; } .g-root #mrMenu.open { display: flex; }
`;


/* ---------- 4. Start: the first time the Guide opens, after the app has drawn its screens ---------- */
let guideBuilt = false;
async function buildGuide() {
  guideBuilt = true;
  const back = S.screen;
  try { await capture(); } catch (e) { console.warn('guide capture', e); }
  S.screen = back;
  const host = $('#guideFeatures');
  const cars = FEATURES.map(f => buildFeature(f, host));
  const io = new IntersectionObserver(es => es.forEach(e => { const c = cars.find(x => x.sec === e.target); if (c) { const was = c.visible; c.visible = e.isIntersecting; if (!was && c.visible) play(c); } }), { threshold: 0.35 });
  cars.forEach(c => io.observe(c.sec));
}
/* ---------- Home clipboard: a little shake, then the folder flies at the viewer into the Guide ----------
   While the whole folder grows, its cover opens all the way like a book, and the top sheet turns back from
   its tilt to straight. The sheet is the real Guide page, twice the screen tall, so at the end its top half is
   exactly the screen and nothing has to be swapped. While it flies nothing in the page moves: the app copies
   in the slides are left out and the first slide (the only one in view at the end) is a still picture of its
   first moment (img/guide_home_slide.jpg, from scripts/capture_guide_slide.mjs). Home stays still behind it. */
/* HOW TO RETAKE THE PICTURE (after changing the Guide, mainly the Home section's first slide):
     1. start the app locally (for example on http://localhost:8001/) and keep a test account ready;
     2. run: node scripts/capture_guide_slide.mjs http://localhost:8001/ <test email> <test password>
        It opens the Guide in a headless Edge, keeps every carousel on its first page, and saves the first
        slide's stage (860x420, at 2x) to src/web/static/img/guide_home_slide.jpg.
     3. reload the app; the folder's top sheet and this zoom use the new picture (both read that file).
   The picture must match the live first slide at its first moment, or the slide jumps when the zoom ends.
   If the first slide is no longer Home's "Your next step", change the selector in the script and in
   screens.css (#gHome .g-slide:first-child .g-stage) together. */
let flying = false;
const SHAKE_MS = 420, FLY_MS = 1100, FLY_EASE = 'cubic-bezier(.55, 0, .45, 1)';
const SHEET_TILT_DEG = 30;   // the top sheet's tilt in the open folder (.hg-folder 26deg + .hg-s1 4deg)
function flyToGuide(btn) {
  if (flying) return;
  if (REDUCED) { go('guide'); return; }
  flying = true;
  btn.classList.add('hg-open', 'hg-shake');   // the folder stays open while it shakes and flies
  setTimeout(() => {
    const vw = document.documentElement.clientWidth, vh = innerHeight;   // the page width, without the scrollbar
    const b = btn.getBoundingClientRect(), s1 = $('.hg-s1', btn), sr = s1.getBoundingClientRect();
    const scx = sr.left + sr.width / 2, scy = sr.top + sr.height / 2;   // centre of the (tilted) top sheet
    // the paper: the page's width, twice the screen's height; its centre is (vw / 2, vh)
    const k0 = s1.offsetWidth / vw;                                     // starts as wide as the sheet
    const from = 'translate(' + (scx - vw / 2) + 'px, ' + (scy - vh) + 'px) rotate(' + SHEET_TILT_DEG + 'deg) scale(' + k0 + ')';
    btn.classList.add('hg-flown');                                      // the top sheet is now the paper; the cover opens
    const paper = document.createElement('div');                       // the paper's ivory edge and shadow
    paper.className = 'hg-paper-flight';
    Object.assign(paper.style, { left: '0px', top: '0px', width: vw + 'px', height: vh * 2 + 'px', transformOrigin: '50% 50%' });
    document.body.appendChild(paper);
    go('guide', { noSlideIn: true, holdPrev: true });
    const g = $('#screenGuide'), r = g.getBoundingClientRect();
    const l = -r.left, t = -r.top, rt = l + vw, bt = t + vh * 2;       // the paper, in the page's own coordinates
    g.classList.add('g-flying');
    g.style.transformOrigin = (vw / 2 - r.left) + 'px ' + (vh - r.top) + 'px';
    g.style.clipPath = 'polygon(' + l + 'px ' + t + 'px, ' + rt + 'px ' + t + 'px, ' + rt + 'px ' + bt + 'px, ' + l + 'px ' + bt + 'px)';
    const opts = { duration: FLY_MS, easing: FLY_EASE, fill: 'forwards' };
    paper.animate([{ transform: from }, { transform: 'none' }], opts);
    const zoom = g.animate([{ transform: from }, { transform: 'none' }], opts);
    // the whole folder grows the same way around the sheet's centre (it does not turn), and fades out
    // once the paper covers the screen, so the huge 3D folder is not drawn for nothing
    const origin = (scx - b.left) + 'px ' + (scy - b.top) + 'px';
    const board = btn.animate([
      { transformOrigin: origin, transform: 'none', opacity: 1, offset: 0 },
      { opacity: 1, offset: .7 },
      { transformOrigin: origin, transform: 'translate(' + (vw / 2 - scx) + 'px, ' + (vh - scy) + 'px) scale(' + (1 / k0) + ')', opacity: 0, offset: 1 }
    ], opts);
    let ended = false;
    const finish = () => {
      if (ended) return; ended = true;
      zoom.cancel(); board.cancel(); paper.remove();
      g.classList.remove('g-flying'); g.style.transformOrigin = g.style.clipPath = '';   // the slides come alive
      endLeaving(); slideMenuIn();
      btn.classList.remove('hg-open', 'hg-shake', 'hg-flown'); flying = false;
    };
    zoom.onfinish = finish;
    setTimeout(finish, FLY_MS + 400);   // also when the tab is hidden and the animation never runs
  }, SHAKE_MS);
}
const heroGuide = $('.hero-guide');

if (heroGuide) heroGuide.addEventListener('click', e => { e.stopPropagation(); flyToGuide(heroGuide); });

/* "Click here" bubble, on a loop while Home is open: wait a random x (5-20 s), show it for a random
   y (2-5 s), hide it, and draw a new x. Leaving Home stops the loop and hides it. */
const HINT_WAIT_S = [5, 20], HINT_SHOW_S = [2, 5];
const randS = ([a, b]) => (a + Math.random() * (b - a)) * 1000;
let hintTimer = 0;
function armHint() {
  if (!heroGuide) return;
  clearTimeout(hintTimer);
  heroGuide.classList.remove('hg-hint-on');
  hintTimer = setTimeout(() => {
    if (!heroGuide.matches(':hover, :focus-visible')) sizeHint(false);   // measured now, Home may have been hidden before
    heroGuide.classList.add('hg-hint-on');
    hintTimer = setTimeout(armHint, randS(HINT_SHOW_S));   // y, then the next x
  }, randS(HINT_WAIT_S));
}
/* the bubble's text box takes the size of the text being shown, so it can ease from one to the other */
function sizeHint(long) {
  const box = heroGuide && $('.hg-hint-txt', heroGuide); if (!box) return;
  const t = $(long ? '.hg-hint-long' : '.hg-hint-short', box);
  box.style.setProperty('--hint-w', t.offsetWidth + 'px'); box.style.setProperty('--hint-h', t.offsetHeight + 'px');
}
if (heroGuide) {
  ['mouseenter', 'focus'].forEach(ev => heroGuide.addEventListener(ev, () => sizeHint(heroGuide.matches(':hover, :focus-visible'))));
  ['mouseleave', 'blur'].forEach(ev => heroGuide.addEventListener(ev, () => sizeHint(heroGuide.matches(':hover, :focus-visible'))));
  requestAnimationFrame(() => sizeHint(false));
  document.fonts && document.fonts.ready.then(() => sizeHint(heroGuide.matches(':hover, :focus-visible')));
}
const homeScreen = $('#screenHome');
if (homeScreen && heroGuide) {
  let onHome = homeScreen.classList.contains('active');
  if (onHome) armHint();
  new MutationObserver(() => {
    const now = homeScreen.classList.contains('active');
    if (now === onHome) return;
    onHome = now;
    if (now) armHint(); else { clearTimeout(hintTimer); heroGuide.classList.remove('hg-hint-on'); }
  }).observe(homeScreen, { attributes: true, attributeFilter: ['class'] });
}

/* the menu button's top sits on the ivory sheet's top; once the sheet scrolls under the Top Bar it stays below the bar */
function placeMenu() {
  const m = $('#screenGuide .g-menu'), body = $('#screenGuide .g-body');
  if (!m || !body || !$('#screenGuide').classList.contains('active')) return;
  const hh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hh')) || 64;
  const g = $('#screenGuide'), want = Math.max(hh, body.getBoundingClientRect().top);
  // while the screen slides in it has a transform, and "fixed" then counts from the screen, not the window
  const from = getComputedStyle(g).transform !== 'none' ? g.getBoundingClientRect().top : 0;
  m.style.top = (want - from) + 'px';
}
window.addEventListener('scroll', placeMenu, { passive: true });
window.addEventListener('resize', placeMenu);
/* follow the screen every frame while it slides in (nav.js slideIn), then once more when it is still */
function placeMenuWhenStill() {
  const g = $('#screenGuide'), end = performance.now() + 4000;
  let still = 0;   // frames in a row with no transform on the screen
  const seen = new Set();
  const tick = () => {
    placeMenu();
    g.getAnimations().forEach(a => { if (!seen.has(a)) { seen.add(a); a.finished.then(placeMenu, placeMenu); } });   // a slow slide (hidden tab) ends after the loop
    still = getComputedStyle(g).transform === 'none' ? still + 1 : 0;
    if (still < 10 && performance.now() < end) requestAnimationFrame(tick);
  };
  tick();
}
/* the one automatic effect when the Guide opens: the TOC slides out, stays TOC_PEEK_MS, then slides back */
const TOC_PEEK_MS = 1000;
let peekTimer = 0;
function slideMenuIn() {
  placeMenuWhenStill();
  const m = $('#screenGuide .g-menu'); if (!m) return;
  clearTimeout(peekTimer);
  m.classList.add('g-toc-peek');
  peekTimer = setTimeout(() => m.classList.remove('g-toc-peek'), TOC_PEEK_MS);
}
/* Leaving the Guide: the menu keeps the state it has now (TOC open or closed) and its place on screen
   while the Guide slides out. The leaving screen has a transform and no pointer events, so without this
   the "fixed" menu would jump to the screen's corner. */
function holdMenu() {
  const g = $('#screenGuide'), m = $('.g-menu', g); if (!m) return;
  clearTimeout(peekTimer);
  const open = m.classList.contains('g-toc-peek') || m.classList.contains('g-toc-open');
  m.classList.toggle('g-toc-held', open);
  const mr = m.getBoundingClientRect(), gr = g.getBoundingClientRect();   // jumped already: count from the screen
  const top = parseFloat(m.style.top) || mr.top - gr.top;                // the viewport top placeMenu gave it
  m.style.top = (top - gr.top) + 'px'; m.style.left = -gr.left + 'px';
}
function releaseMenu() {
  const m = $('#screenGuide .g-menu'); if (!m) return;
  m.classList.remove('g-toc-held', 'g-toc-peek', 'g-toc-open'); m.style.left = '';
}
{
  const g = $('#screenGuide');
  let wasLeaving = false;
  if (g) new MutationObserver(() => {   // runs before the next frame is drawn, so no frame shows the jump
    const now = g.classList.contains('leaving');
    if (now === wasLeaving) return;
    wasLeaving = now;
    if (now && !g.classList.contains('active')) holdMenu(); else if (!now) releaseMenu();
  }).observe(g, { attributes: true, attributeFilter: ['class'] });
}
RENDER.guide = function () {
  if (!flying) slideMenuIn();   // after a paper flight it comes in when the flight ends
  showGuideContext();
  if (!guideBuilt) buildGuide();
};

/* ---------- 5. Guide TOC: scrolls to its section, and the current section is marked ---------- */
/* The menu button toggles the TOC: a click shows it, another click hides it. During the opening peek a click
   decides at once (hides it), and the peek's own timer no longer applies. */
{
  const m = $('#screenGuide .g-menu'), burger = m && $('.g-burger', m);
  if (burger) {
    const shown = () => m.classList.contains('g-toc-open') || m.classList.contains('g-toc-peek');
    const sync = () => burger.setAttribute('aria-expanded', String(m.classList.contains('g-toc-open')));
    burger.addEventListener('click', () => {
      clearTimeout(peekTimer);
      const open = !shown();
      m.classList.remove('g-toc-peek');
      m.classList.toggle('g-toc-open', open);
      sync();
    });
    // a click or tap outside the menu closes a TOC that was opened by click
    document.addEventListener('click', e => { if (m.classList.contains('g-toc-open') && !e.target.closest('.g-menu')) { m.classList.remove('g-toc-open'); sync(); } });
    // Escape closes it too. A modal or the Account Menu keeps the key: this listener runs before the one in main.js
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || e.defaultPrevented || S.screen !== 'guide' || S.modal.length || !$('#userMenu').hidden || !m.classList.contains('g-toc-open')) return;
      e.preventDefault(); m.classList.remove('g-toc-open'); sync(); burger.focus({ preventScroll: true });
    });
    sync();
  }
}
document.addEventListener('click', e => {
  const a = e.target.closest('.g-toc a'); if (!a) return;
  e.preventDefault();
  const el = document.getElementById(a.getAttribute('href').slice(1));
  const hh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hh')) || 64;
  window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - hh - 20, behavior: REDUCED ? 'auto' : 'smooth' });
});
window.addEventListener('scroll', () => {
  if (!$('#screenGuide').classList.contains('active')) return;
  let cur = null;
  $$('.g-feat, .g-part').forEach(s => { if (s.getBoundingClientRect().top < window.innerHeight * 0.4) cur = s.id; });
  $$('.g-toc a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + cur));
}, { passive: true });

/* ---------- 6. Feedback Form and Report Modal (modals/feedback_form.js) ---------- */
initFeedbackForms();
/* The Report Modal offers to attach the open report's session_id or the open script's name (not ticked by default) */
function openReport(where) {
  const sc = S.readerScript;
  if (where.startsWith('Report') && S.currentSession?.remote) openFeedbackModal(where, { sessionId: S.currentSession.id });   // a 'local-N' id is rejected by the server
  else if (where.startsWith('Script Reader') && sc) openFeedbackModal(where, { scriptTitle: sc.cardName || sc.title });
  else openFeedbackModal(where);
}
$('#histFbBtn').addEventListener('click', () => openReport('Home › History'));
$('#pickerFbBtn').addEventListener('click', () => openReport('Practice › Text Picker'));
$('#voiceFbBtn').addEventListener('click', () => openReport('Practice › Voice Input'));
$('#schFbBtn').addEventListener('click', () => openReport('Schedule'));
/* Script Reader: view or edit mode, both from the Script Studio and from Saved Scripts */
$('#readerFbBtn').addEventListener('click', () => openReport('Script Reader' + ($('#mrSave').hidden ? '' : ' › Edit')));
$('#savedMenuFbBtn').addEventListener('click', () => openReport('Script Studio › Saved Menu'));
$('#composerFbBtn').addEventListener('click', () => openReport('Script Studio › Composer'));

/* Report Flag in the top right corner of every other Home box. Some boxes are drawn again by their
   screen code (innerHTML), so the flag is put back each time it goes missing. */
const FLAG_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>';
function boxName(box, where, fixed) {
  const h = $('h2, h3', box), name = (typeof fixed === 'function' ? fixed() : fixed) || (h && h.textContent.trim());
  return name && name !== where ? where + ' › ' + name : where;
}
/* fixed: a set box name, for boxes whose first heading is not their name (Report Overview: the verdict) */
function addFlag(box, where, fixed) {
  where = where || 'Home';
  if ($(':scope > .fb-corner', box)) return;
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'fb-btn fb-corner'; b.title = T('feedback.flag'); b.innerHTML = FLAG_SVG;
  b.addEventListener('click', e => { e.stopPropagation(); openReport(boxName(box, where, fixed)); });
  const label = () => b.setAttribute('aria-label', T('feedback.flagWith', { name: boxName(box, where, fixed) }));   // headings get their text later (i18n)
  ['focus', 'mouseenter'].forEach(ev => b.addEventListener(ev, label));
  label(); requestAnimationFrame(label);
  box.classList.add('has-fb-corner');
  box.append(b);
}
$$('#schTodayPanel, #latestPanel, #screenHome .chartbox').forEach(box => {
  addFlag(box);
  new MutationObserver(() => addFlag(box)).observe(box, { childList: true });
});
addFlag($('#screenProfile .profile-card'), 'Profile');
/* Schedule popups: Day Drawer (the day's sessions) and the practice event form (new or edit) */
[['#schDayDrawer', () => 'Schedule › Day Drawer'], ['#schEventModal', () => 'Schedule › ' + $('#schEventTitle').textContent.trim()]].forEach(([sel, where]) => {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'fb-btn sch-title-fb'; b.title = T('feedback.flag'); b.innerHTML = FLAG_SVG;
  b.setAttribute('aria-label', T('feedback.flagWindow'));
  b.addEventListener('click', () => openReport(where()));
  $(sel + ' .sch-title').append(b);
});
/* Script Studio: every Assistant message that has buttons to choose from (Script Bubble, template
   choices, Generate, Retry) gets a flag. Bubbles are added and redrawn all the time, so the feed is watched. */
const chatFeed = $('#chatFeed');
function flagChoiceBubbles() {
  $$('.bubble.ai', chatFeed).forEach(b => {
    if (!$('button:not(.fb-corner)', b)) return;
    addFlag(b, 'Script Studio', () => ($('.fcard', b) ? 'Script Bubble' : 'Assistant message'));
  });
}
if (chatFeed) { flagChoiceBubbles(); new MutationObserver(flagChoiceBubbles).observe(chatFeed, { childList: true, subtree: true }); }
/* Report: Overview (with the Coach Bubble), Key Numbers, Score Card, and the Report State that replaces
   them when the audio could not be scored. RENDER.report draws them again for each session. */
addFlag($('#volBox .chartbox'), 'Report');
/* Component Detail: one flag on the window's corner, the same for every tab; it names the open tab */
addFlag($('#componentDetail .box'), 'Report', () => {
  const tab = $('#mpartTabs [aria-selected="true"]');
  return 'Component Detail' + (tab ? ' › ' + tab.textContent.trim() : '');
});
$('#componentDetail .box').prepend($('#componentDetail .box > .fb-corner'));   // first, so it can stick to the top while the window scrolls
[['#repOverview', 'Overview'], ['#repKeyNumbers', 'Key Numbers'], ['#repScoreCard', 'Score Card'], ['#repState', 'Report State']].forEach(([sel, name]) => {
  const box = $(sel);
  addFlag(box, 'Report', name);
  new MutationObserver(() => addFlag(box, 'Report', name)).observe(box, { childList: true });
});
/* Settings Modal: the list and each detail pane have their own flag, so it slides with its pane */
$$('#settingsList, #settingsDetail > section').forEach(pane => addFlag(pane, 'Settings'));

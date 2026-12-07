import { coachNoteMode } from './coach_mode.js';
import { api, readJson } from '../api.js';
import { chart, hideTip, showTip } from '../charts.js';
import { ADR, adviceList, fx, hasBase, paceWindows, progressDelta, sh } from '../data.js';
import { T } from '../i18n.js';
import { endLeaving, go, moveSegPills } from '../nav.js';
import { deltaPill } from '../screens/home.js';
import { CONFIG, RENDER, S } from '../state.js';
import { openWordCoach, openSentenceCoach, closeWordCoach } from './word_coach.js';
import { practiceAgain } from './practice.js';
import { $, $$, IC, esc, fmtTime, plain } from '../utils.js';

/* ---------- Report ---------- */
export const FILLERS = ['um', 'uh', 'er'];
export const fillerOf = w => w.fillerText || FILLERS[w.i % 3];
export function wordHtml(w) {
  const cls = { wrong: 'w-wrong', near: 'w-near', missing: 'w-missing' }[w.status];
  let h = cls
    ? '<button type="button" class="w ' + cls + '" data-i="' + w.i + '" aria-label="' + esc(plain(w.raw) + ', ' + T({ wrong: 'tip.wrongT', near: 'tip.nearT', missing: 'tip.missT' }[w.status])) + '">' + esc(w.raw) + '</button>'
    : '<span class="w" data-i="' + w.i + '">' + esc(w.raw) + '</span>';
  if (w.fillerAfter) h += ' <span class="fillerchip" data-wi="' + w.i + '" data-k="filler">' + fillerOf(w) + '</span>';
  if (w.pauseAfter && w.pauseAfter.kind !== 'natural') {
    const forgot = w.pauseAfter.kind === 'forgot', d = w.pauseAfter.dur.toFixed(1);
    h += ' <span class="pausechip ' + (forgot ? 'bad' : 'warn') + '" data-wi="' + w.i + '" data-k="pause" role="img" aria-label="' + esc(T(forgot ? 'report.pauseForgot' : 'report.pauseHes')) + ', ' + d + ' s">' + d + ' s</span>';
  }
  return h;
}
export function buildTranscript(an) {
  const stats = window.EvaluateClient.sentenceErrorStats(an.words);
  return an.sentences.map((_, si) => {
    const ws = an.words.filter(w => w.si === si), first = ws.find(w => w.start != null), t0 = first ? first.start : 0;
    const practice = window.EvaluateClient.needsSentencePractice(stats.find(x => x.si === si), CONFIG.RETRY.minRatio) ? ' <button type="button" class="wc-sent-btn" data-si="' + si + '" aria-label="' + esc(T('wc.practiceSentence')) + '">&#8635; ' + esc(T('wc.practiceSentence')) + '</button>' : '';
    return '<div class="tx-row"><button type="button" class="tx-time" data-t0="' + t0.toFixed(2) + '" aria-label="' + esc(T('report.playFrom', { t: fmtTime(t0) })) + '">' + fmtTime(t0) + '</button><div class="tx-text">' + ws.map(wordHtml).join(' ') + practice + '</div></div>';
  }).join('');
}

/* ---- hover notes: what went wrong at this exact spot (replaces the old legend + caption under the transcript) ---- */
export function tipWord(w) {
  const L = ['• ' + T({ wrong: 'tip.wrong', near: 'tip.near', missing: 'tip.missing' }[w.status])];
  if (w.fillerAfter) L.push('• ' + T('tip.fillerAfter', { f: fillerOf(w) }));
  if (w.pauseAfter && w.pauseAfter.kind !== 'natural') L.push('• ' + T(w.pauseAfter.kind === 'forgot' ? 'tip.forgotAfter' : 'tip.hesAfter', { d: w.pauseAfter.dur.toFixed(1) }));
  return '“' + plain(w.raw) + '”\n' + L.join('\n');
}
export function tipFor(el) {
  const an = S.currentSession && S.currentSession.an; if (!an) return null;
  const k = el.getAttribute('data-k');
  if (k) {
    const w = an.words[+el.getAttribute('data-wi')]; if (!w) return null;
    const head = T('tip.after', { w: plain(w.raw) });
    return k === 'filler' ? head + '\n• ' + T('tip.filler', { f: fillerOf(w) })
      : head + '\n• ' + T(w.pauseAfter.kind === 'forgot' ? 'tip.forgot' : 'tip.hes', { d: w.pauseAfter.dur.toFixed(1) });
  }
  const w = an.words[+el.getAttribute('data-i')];
  return w && w.status !== 'ok' ? tipWord(w) : null;
}
export function bindTxTips() {
  const tx = $('#transcriptView'), sel = '.w[data-i], .pausechip[data-k], .fillerchip[data-k]';
  const at = e => { const el = e.target.closest && e.target.closest(sel); return el ? tipFor(el) : null; };
  tx.addEventListener('mouseover', e => { const t = at(e); if (t) showTip(t, e.clientX, e.clientY); else hideTip(); });
  tx.addEventListener('mousemove', e => { if ($('#tip').style.display === 'block') { const t = at(e); if (t) showTip(t, e.clientX, e.clientY); } });
  tx.addEventListener('mouseleave', hideTip);
  tx.addEventListener('focusin', e => { const t = at(e); if (t) { const r = e.target.getBoundingClientRect(); showTip(t, r.left + r.width / 2, r.top); } });
  tx.addEventListener('focusout', hideTip);
  window.addEventListener('scroll', hideTip, { passive: true });
}

/* ---- transcript highlight filters ---- */
let txFilter = 'all';
export function buildTxFilters(an) {
  const wrong = an.words.filter(w => w.status === 'wrong').length;
  const near = an.words.filter(w => w.status === 'near').length;
  const missing = an.words.filter(w => w.status === 'missing').length;
  const pause = an.words.filter(w => w.pauseAfter && w.pauseAfter.kind !== 'natural').length;
  const filler = an.words.filter(w => w.fillerAfter).length;
  const items = [
    ['all', T('report.filterAll'), wrong + near + missing + pause + filler, null],
    ['wrong', T('report.filterWrong'), wrong, 'var(--bad)'],
    ['near', T('report.filterNear'), near, 'var(--warn-mark)'],
    ['missing', T('report.filterMissing'), missing, 'var(--muted)'],
    ['pause', T('report.filterPause'), pause, 'var(--bad)'],
    ['filler', T('report.filterFiller'), filler, 'var(--accent)']
  ].filter(x => x[0] === 'all' || x[2] > 0);
  return items.map(([id, label, count, dot]) =>
    '<button type="button" class="tx-flt" data-tx-filter="' + id + '" aria-pressed="' + String(txFilter === id) + '">' +
    (dot ? '<span class="tx-flt-dot" style="background:' + dot + '" aria-hidden="true"></span>' : '') +
    esc(label) + (count > 0 ? ' (' + count + ')' : '') + '</button>'
  ).join('');
}
export function setTxFilter(kind) {
  txFilter = kind || 'all';
  $$('#txFilters .tx-flt').forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute('data-tx-filter') === txFilter)));
  const all = txFilter === 'all';
  $$('#transcriptView .w').forEach(el => {
    const keep = all || (txFilter === 'wrong' && el.classList.contains('w-wrong')) ||
      (txFilter === 'near' && el.classList.contains('w-near')) ||
      (txFilter === 'missing' && el.classList.contains('w-missing'));
    el.classList.toggle('tx-dim', !keep);
  });
  $$('#transcriptView .pausechip').forEach(el => el.classList.toggle('tx-dim', !all && txFilter !== 'pause'));
  $$('#transcriptView .fillerchip').forEach(el => el.classList.toggle('tx-dim', !all && txFilter !== 'filler'));
}

/* ---- score breakdown: clickable cards that slide into the inline detail view (no modal overlay) ---- */
const CHEV_R = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
export function partsHtml(sc) {
  const rows = [
    ['A', 'pA', 'wA', sc.A, T('report.dA', { n: sc.sub + sc.del, total: sc.N })],
    ['F', 'pF', 'wF', sc.F, T('report.dF')],
    ['P', 'pP', 'wP', sc.P, T('report.dP')],
    ['S', 'pS', 'wS', sc.S, T('report.dS', { n: sc.cosOk, total: sc.nSent })]
  ];
  return '<ul class="part-list">' + rows.map(([key, nameKey, weightKey, val, desc]) => {
    const num = Number.isFinite(val) ? Math.max(0, Math.min(100, Math.round(val))) : 0;
    const tone = !Number.isFinite(val) ? '' : val >= CONFIG.PART_GOOD_MIN ? '' : val >= 70 ? ' warn' : ' bad';
    return '<li><button type="button" class="part-btn' + tone + '" data-open-part="' + key + '">' +
      '<div class="part-btn-top"><span class="part-btn-name"><strong>' + esc(T('report.' + nameKey)) + '</strong><small>' + esc(T('report.' + weightKey)) + '</small></span>' +
      '<span class="part-btn-score">' + esc(sh(val)) + CHEV_R + '</span></div>' +
      '<div class="bar" aria-hidden="true"><i style="width:' + num + '%"></i></div>' +
      '<span class="part-btn-sub">' + esc(desc) + '</span></button></li>';
  }).join('') + '</ul>';
}
export function scoreRingHtml(sc) {
  const r = 40, circ = +(2 * Math.PI * r).toFixed(2);
  const val = sc.overall != null && Number.isFinite(sc.overall) ? Math.max(0, Math.min(100, sc.overall)) : 0;
  const offset = +(circ * (1 - val / 100)).toFixed(2);
  return '<div class="rep-ring-wrap">' +
    '<svg viewBox="0 0 100 100" class="rep-ring-svg" aria-hidden="true">' +
    '<circle cx="50" cy="50" r="' + r + '" class="rep-ring-bg"></circle>' +
    '<circle cx="50" cy="50" r="' + r + '" class="rep-ring-fg" stroke-dasharray="' + circ + '" stroke-dashoffset="' + offset + '"></circle></svg>' +
    '<div class="rep-ring-center">' +
    (sc.overall != null ? '<b class="num">' + esc(sh(sc.overall)) + '</b><span>' + esc(T('report.outOf')) + '</span>' : '<b>' + esc(T('common.na')) + '</b>') +
    '</div></div>';
}
export const overallLabel = v => (v >= 85 ? 'good' : v >= 70 ? 'fair' : v >= 50 ? 'improve' : 'more');
/* AI coach note: one short, friendly paragraph about the whole take.
   PLACEHOLDER: fixed text until the LLM feedback call is ready. Whoever adds that call replaces the
   body of this function (or fills #repCoachNote later with plain text; it is shown as text, not HTML). */
export function coachNote(s) {
  return T('overview.coachPlaceholder', { name: S.user ? S.user.name : '' });
}
const coachCache = new Map();
const coachPending = new Map();
function renderCoachNote(el, note, s) {
  el.replaceChildren();
  const label = document.createElement('div'); label.className = 'cn-label'; label.textContent = T(note.source === 'rule' ? (s.sc.status === 'insufficient_audio' ? 'overview.ruleLabelNoScore' : 'overview.ruleLabel') : (s.sc.status === 'insufficient_audio' ? 'overview.aiLabelNoScore' : 'overview.aiLabel')); el.append(label);
  const summary = document.createElement('div'); summary.textContent = note.summary; el.append(summary);
  if (note.focus.length) {
    const list = document.createElement('ul'); list.className = 'cn-list';
    note.focus.slice(0, CONFIG.COACH.maxFocus).forEach(text => { const li = document.createElement('li'); li.textContent = text; list.append(li); });
    el.append(list);
  }
  const next = document.createElement('div'); next.className = 'cn-next'; next.textContent = T('overview.nextStep') + ': ' + note.next_step; el.append(next);
  el.removeAttribute('aria-busy');
}
function insufficientCoachNote(s) {
  const key = s.sc.reason === 'low_voiced_ratio' ? 'overview.insLow' : 'overview.insEmpty';
  return { source: 'rule', summary: T(key + 'Summary'), focus: [T(key + 'Focus1'), T(key + 'Focus2')], next_step: T(key + 'Next') };
}
function fetchCoachNote(s) {
  if (!coachPending.has(s.id)) {
    const pending = (async () => {
      const { ok, j } = await readJson(await api('/api/sessions/' + encodeURIComponent(s.id) + '/coach-note', { method: 'POST' }));
      if (!ok || !j || typeof j.summary !== 'string' || !Array.isArray(j.focus) || typeof j.next_step !== 'string') throw new Error('Invalid feedback');
      coachCache.set(s.id, j);
      return j;
    })().finally(() => coachPending.delete(s.id));
    coachPending.set(s.id, pending);
  }
  return coachPending.get(s.id);
}
/* Opening an old report: the Assistant's note loads with the report, so the page shows whole (waits at most maxMs) */
export function prefetchCoachNote(s, maxMs = CONFIG.COACH.reportWaitS * 1000) {
  const mode = coachNoteMode(s);
  if (mode === 'none' || mode === 'client-rule' || coachCache.has(s.id)) return Promise.resolve();
  return Promise.race([fetchCoachNote(s).catch(() => {}), new Promise(r => setTimeout(r, maxMs))]);
}
export async function loadCoachNote(s) {
  const user = S.user;
  const mode = coachNoteMode(s); if (mode === 'none') return;
  const el = $('#repCoachNote'); if (!el) return;
  if (mode === 'client-rule') { renderCoachNote(el, insufficientCoachNote(s), s); return; }
  if (coachCache.has(s.id)) { renderCoachNote(el, coachCache.get(s.id), s); return; }
  el.replaceChildren(); el.setAttribute('aria-busy', 'true');
  for (let i = 0; i < 3; i++) { const bar = document.createElement('span'); bar.className = 'skel cn-skel'; el.append(bar); }
  try {
    const j = await fetchCoachNote(s);
    if (S.user === user && S.currentSession === s && $('#repCoachNote') === el) renderCoachNote(el, j, s);
  } catch (_) {
    if (S.user === user && S.currentSession === s && $('#repCoachNote') === el) { if (s.sc.status === 'insufficient_audio') renderCoachNote(el, insufficientCoachNote(s), s); else { el.textContent = coachNote(s); el.removeAttribute('aria-busy'); } }
  }
}
const OV_IC = {
  good: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>',
  warn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17l6-6 4 4 8-8M14 7h7v7"/></svg>',
  focus: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/></svg>',
  pace: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 13l4-4M4 18a9 9 0 1 1 16 0"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5v14M15 5v14"/></svg>',
  filler: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>',
  words: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h10M4 18h7"/></svg>',
  pitch: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12c2-5 4-5 6 0s4 5 6 0 4-5 6 0"/></svg>'
};
export function overviewHtml(s) {
  const sc = s.sc;
  const parts = [['pA', sc.A], ['pF', sc.F], ['pP', sc.P], ['pS', sc.S]].map(p => ({ name: T('report.' + p[0]), v: p[1] }));
  const vp = parts.filter(p => Number.isFinite(p.v));
  const hi = vp.length ? vp.reduce((m, p) => (p.v > m.v ? p : m)) : null, lo = vp.length ? vp.reduce((m, p) => (p.v < m.v ? p : m)) : null;
  const adv = adviceList(sc, 1)[0];
  const band = sc.overall != null ? overallLabel(EvaluateClient.displayRound(sc.overall)) : null;
  const verdict = band ? T('overview.verdict_' + band) : T('overview.na');
  // three short cards: what went best, what to improve, what to do next
  const cards = [];
  if (!lo) { /* no part could be scored */ } else if (lo.v >= CONFIG.PART_GOOD_MIN) cards.push(['good', T('overview.strongest'), esc(T('overview.allGood')), 'solo']);
  else {
    cards.push(['good', T('overview.strongest'), '<b>' + esc(hi.name) + '</b>']);
    cards.push(['warn', T('overview.improve'), '<b>' + esc(lo.name) + '</b>']);
  }
  cards.push(['focus', T('overview.focus'), adv ? '<b>' + esc(adv.area.charAt(0).toUpperCase() + adv.area.slice(1)) + '.</b> ' + esc(adv.text) : esc(T('part.nothing'))]);
  return '<div class="ov-deco" aria-hidden="true"></div>' +
    '<p class="ov-eyebrow">' + esc(T('overview.title')) + '</p>' +
    '<h2 class="ov-verdict' + (band ? ' ' + band : '') + '">' + esc(verdict) + '</h2>' +
    '<div class="ov-coach"><span class="ov-coach-av" aria-hidden="true">' + IC.ai + '</span><div class="ov-coach-in">' +
      '<p class="ov-coach-who">' + esc(T('overview.coachWho')) + '</p>' +
      '<div class="ov-coach-text" id="repCoachNote">' + esc(coachNote(s)) + '</div></div></div>' +
    '<ul class="ov-cards">' + cards.map(c => '<li class="ov-card ' + c[0] + (c[3] ? ' ' + c[3] : '') + '"><span class="ov-ic" aria-hidden="true">' + OV_IC[c[0]] + '</span><div><p class="ov-k">' + esc(c[1]) + '</p><p class="ov-v">' + c[2] + '</p></div></li>').join('') + '</ul>';
}
/* Key numbers: 5-tile horizontal strip directly under AI Coach Note, with green "on target"
   or amber "work on it" indicator dot and target hint */
export function keyNumbersHtml(sc) {
  const state = v => (v == null ? '' : v >= CONFIG.PART_GOOD_MIN ? 'ok' : 'warn');
  const tiles = [
    ['pace', sc.wpm == null ? esc(T('common.na')) : Math.round(sc.wpm) + '<small>' + esc(T('report.unitWpm')) + '</small>', T('overview.gPace'), T('overview.tPace'), sc.Fwpm],
    ['pause', esc(fx(sc.H, 1)) + '<small>/m</small>', T('overview.gHes'), T('overview.tHes'), sc.Fpause],
    ['filler', sc.R == null ? esc(T('common.na')) : fx(sc.R, 1) + '<small>%</small>', T('overview.gFiller'), T('overview.tFiller'), sc.Ffiller],
    ['words', sc.sub == null || sc.del == null ? esc(T('common.na')) : esc(T('overview.gWords', { n: sc.sub + sc.del, total: sc.N })), T('overview.gWrong'), T('overview.tWrong'), sc.A],
    ['pitch', sc.Rst == null ? esc(T('common.na')) : fx(sc.Rst, 1) + '<small>' + esc(T('report.unitSt')) + '</small>', T('overview.gPitch'), T('overview.tPitch'), sc.Ppitch]
  ];
  return '<ul class="kn-list" aria-label="' + esc(T('overview.keyNumbers')) + '">' + tiles.map(x => {
    const st = state(x[4]), stTxt = st ? T(st === 'ok' ? 'overview.onTarget' : 'overview.workOn') : '';
    return '<li class="kn ' + st + '"' + (st ? ' title="' + esc(stTxt) + '"' : '') + '>' +
      '<div class="kn-top"><span class="kn-lab">' + esc(x[2]) + '</span><span class="kn-dot" aria-hidden="true"></span></div>' +
      '<div class="kn-val">' + x[1] + '</div>' +
      '<span class="kn-target">' + esc(x[3]) + '</span>' +
      (st ? '<span class="sr-only">' + esc(stTxt) + '</span>' : '') + '</li>';
  }).join('') + '</ul>';
}
let activePartKey = 'A';
export function mountReport(host) {
  const state = $('#repState'), main = $('#repMain');
  if (state.parentElement !== host || main.parentElement !== host) host.append(state, main);
}
RENDER.report = function () {
  const s = S.currentSession;
  if (!s) { go('home'); return; }
  if ($('#repMain').parentElement === $('#practiceReportHost')) { endLeaving(); delete $('#practiceReportHost').dataset.sid; }
  mountReport($('#screenReport'));
  $('#repMeta').textContent = T('report.meta', { title: s.title, accent: s.accent ? T('report.accentPart', { accent: s.accent }) : '' });
  $('#repHeadActions').hidden = false;
  renderReportBody(s);
};
export function renderReportBody(s, { inPractice = false } = {}) {
  $('#reportTailAudioError').classList.remove('show');
  const sc = s.sc, an = s.an;
  $('#player').hidden = !!s.remote && !s.audioUrl;   // compact session or audio file not available
  const bad = sc.status !== 'ok';
  $('#repState').hidden = !bad; $('#repMain').hidden = bad;
  hideTip();
  if (bad) {
    $('#repState').innerHTML = '<div class="panel state"><span class="pill bad">' + IC.alert + esc(T('common.na')) + '</span><h2>' + esc(T('report.stInsT')) + '</h2><p>' + esc(sc.reason === 'empty_transcript' ? T('eval.insEmpty') : T('report.stInsD', { p: Math.floor(Math.round((sc.voicedRatio || 0) * 100 * 1e6) / 1e6) })) + ' ' + esc(T('report.stInsNotScored')) + (s.remote ? ' ' + esc(T('report.stInsKept', { n: CONFIG.RETENTION.insufficientDays })) : '') + '</p><div class="ov-coach"><span class="ov-coach-av" aria-hidden="true">' + IC.ai + '</span><div class="ov-coach-in"><p class="ov-coach-who">' + esc(T('overview.coachWho')) + '</p><div class="ov-coach-text" id="repCoachNote"></div></div></div><button class="btn btn-primary" type="button" data-go="practice">' + esc(T('report.stInsCta')) + '</button></div>';
    if (inPractice) { const button = $('#repState [data-go=practice]'); button.removeAttribute('data-go'); button.onclick = () => practiceAgain().catch(console.error); }
    loadCoachNote(s);
    return;
  }
  $('#repOverview').innerHTML = overviewHtml(s);
  loadCoachNote(s);
  $('#repKeyNumbers').innerHTML = keyNumbersHtml(sc);
  txFilter = 'all';
  if ($('#txFilters')) $('#txFilters').innerHTML = buildTxFilters(an);
  $('#transcriptView').innerHTML = buildTranscript(an);
  playRate = 1;
  if ($('#playSpeed')) $('#playSpeed').textContent = '1x';
  S.play = { t: 0, on: false, iv: null };
  bindPlayerAudio(s);
  const pd = progressDelta(S.sessions.filter(x => x.ts <= s.ts));
  const band = sc.overall != null ? overallLabel(EvaluateClient.displayRound(sc.overall)) : null;
  const verdict = band ? T('overview.verdict_' + band) : T('overview.na');
  $('#repScoreOverview').innerHTML =
    '<div class="rep-ring-head">' + scoreRingHtml(sc) +
    '<div class="rep-ring-info"><h3>' + esc(T('report.overall')) + '</h3>' +
    '<p class="rep-ring-verdict">' + esc(verdict) + '</p>' +
    '<div class="rep-ring-delta">' + (pd.d == null ? '<p class="note">' + esc(T('report.deltaNeed', { n: pd.n })) + '</p>' : deltaPill(pd, false)) + '</div></div></div>' +
    '<div class="rep-parts-head"><h3>' + esc(T('report.parts')) + '</h3><span>' + esc(T('report.partsHint')) + '</span></div>' +
    partsHtml(sc) +
    (hasBase(sc) ? '' : '<p class="note" style="margin-top:12px">' + esc(T('report.noBaseline')) + '</p>');
  closePartDetail(false);
  drawVolume(s);
  updatePlayer();
  fitReportAside();
};
/* Top-pinned right score deck height sync (no CSS zoom hack, no negative sticky offsets).
   On desktop the right card stays pinned under the top bar; its header stays locked while
   the detail body scrolls independently whenever content exceeds the viewport height. */
let syncRaf = 0;
export function fitReportAside() {
  if (syncRaf) cancelAnimationFrame(syncRaf);
  syncRaf = requestAnimationFrame(() => {
    syncRaf = 0;
    const track = $('#repDeckTrack'), vp = $('#repDeckViewport');
    if (!track || !vp) return;
    if (window.innerWidth <= 960) { vp.style.height = ''; return; }
    const hh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hh')) || 64;
    const maxH = Math.max(320, window.innerHeight - hh - 32);
    const inDetail = track.classList.contains('show-detail');
    if (inDetail) {
      const bar = $('#repScoreDetail .rep-detail-bar'), meta = $('#repScoreDetail .rep-detail-meta'), body = $('#mpartBody');
      const natural = (bar ? bar.offsetHeight : 0) + (meta ? meta.offsetHeight : 0) + (body ? body.offsetHeight : 0) + 42;
      if (natural > 42) vp.style.height = Math.min(natural, maxH) + 'px';
    } else {
      const ov = $('#repScoreOverview');
      if (ov && ov.scrollHeight > 0) vp.style.height = Math.min(ov.scrollHeight, maxH) + 'px';
    }
  });
}
export function reportVisible() { return (S.screen === 'report' && $('#repMain').parentElement === $('#screenReport')) || (S.screen === 'practice' && !!S.practiceReport && $('#repMain').parentElement === $('#practiceReportHost')); }
window.addEventListener('resize', () => { if (reportVisible()) fitReportAside(); });
if (window.ResizeObserver) {
  const ro = new ResizeObserver(() => { if (reportVisible()) fitReportAside(); });
  ['#repScoreOverview', '#mpartBody'].forEach(sel => { const el = $(sel); if (el) ro.observe(el); });
}

/* ---- detail windows. Assessments and suggestions are deterministic templates over the scores (the LLM never grades). ---- */
export const PART_KEYS = { A: 'pA', F: 'pF', P: 'pP', S: 'pS' };
export const bandOf = v => (v >= CONFIG.PART_GOOD_MIN ? 'good' : v >= 70 ? 'mid' : 'low');
export const BAND_PILL = { good: 'ok', mid: 'warn', low: 'bad' };
export const secHtml = (title, inner) => '<section class="dsec"><h3>' + esc(title) + '</h3>' + inner + '</section>';
export function tipsHtml(list) {
  return list.length ? '<ul class="todo">' + list.map(t => '<li><span>' + esc(t) + '</span></li>').join('') + '</ul>' : '<p class="note">' + esc(T('part.nothing')) + '</p>';
}
export function statRows(head, rows) {
  return '<table class="stbl"><thead><tr>' + head.map(h => '<th scope="col">' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map(r => '<tr><th scope="row">' + esc(r[0]) + '</th>' + r.slice(1, -1).map(c => '<td class="mute">' + esc(c) + '</td>').join('') + '<td>' + esc(r[r.length - 1]) + '</td></tr>').join('') + '</tbody></table>';
}
export function wordChips(ws, max) {
  return '<div class="chipwrap">' + ws.slice(0, max).map(w => '<button type="button" class="chipw ' + w.status + '" data-wi="' + w.i + '">' + esc(plain(w.raw)) + '</button>').join('') +
    (ws.length > max ? '<span class="note">' + esc(T('part.more', { n: ws.length - max })) + '</span>' : '') + '</div>';
}
export const chartBox = (title, capId, chId, extra) => '<div class="chartbox dchart"><h3>' + esc(title) + '</h3><p class="cap" id="' + capId + '"></p><div class="chart" id="' + chId + '"></div>' + (extra ? '<p class="note read">' + esc(extra) + '</p>' : '') + '</div>';

export function partA(s) {
  const sc = s.sc, an = s.an, bad = sc.sub + sc.del;
  const rev = an.words.filter(w => w.status === 'wrong' || w.status === 'missing');
  const tips = [];
  if (sc.sub) tips.push(T('part.A_tipWrong', { n: sc.sub }));
  if (sc.del) tips.push(T('part.A_tipMiss', { n: sc.del }));
  return secHtml(T('part.assess'), '<p>' + esc(T('part.A_' + bandOf(sc.A), { bad, total: sc.N, ok: sc.N - bad })) + '</p>') +
    secHtml(T('part.measured'), statRows([T('part.colMeasure'), T('part.colNote'), T('part.colCount')], [
      [T('part.A_total'), T('part.A_totalH'), sc.N], [T('part.A_wrong'), T('part.A_wrongH'), sc.sub],
      [T('part.A_miss'), T('part.A_missH'), sc.del], [T('part.A_near'), T('part.A_nearH'), sc.near]
    ]) + '<p class="note" style="margin-top:8px">' + esc(T('part.A_formula', { bad, total: sc.N, a: sh(sc.A) })) + '</p>') +
    (rev.length ? secHtml(T('part.review'), '<p class="note" style="margin-bottom:8px">' + esc(T('part.reviewHint')) + '</p>' + wordChips(rev, 16)) : '') +
    secHtml(T('part.suggest'), tipsHtml(tips));
}
export function partF(s) {
  const sc = s.sc, an = s.an, areas = [], tips = [];
  if (sc.Fwpm != null && sc.Fwpm < 85) areas.push(T('report.areaWpm'));
  if (sc.Fpause != null && sc.Fpause < 85) areas.push(T('report.areaPause'));
  if (sc.Ffiller != null && sc.Ffiller < 85) areas.push(T('report.areaFiller'));
  if (sc.Fwpm != null && sc.Fwpm < 85) tips.push(T(sc.wpm < ADR.wpmLo ? 'part.F_tipSlow' : 'part.F_tipFast', { v: Math.round(sc.wpm) }));
  if (sc.Fpause != null && sc.Fpause < 85) tips.push(T('part.F_tipPause', { v: fx(sc.H, 1) }));
  if (sc.Ffiller != null && sc.Ffiller < 85) tips.push(T('part.F_tipFiller', { v: fx(sc.R, 1) }));
  const win = paceWindows(an), inBand = win.filter(w => w.wpm >= ADR.wpmLo && w.wpm <= ADR.wpmHi).length;
  const longest = an.pauses.reduce((m, p) => (!m || p.dur > m.dur ? p : m), null), hes = an.pauses.filter(p => p.kind !== 'natural').length;
  return secHtml(T('part.assess'), '<p>' + esc(T('part.F_' + bandOf(sc.F)) + (areas.length ? ' ' + T('part.F_watch', { areas: areas.join(', ') }) : '')) + '</p>') +
    secHtml(T('part.measured'), statRows([T('part.colMeasure'), T('part.colResult'), T('part.colTarget'), T('part.colScore')], [
      [T('part.F_pace'), (sc.wpm == null ? T('common.na') : Math.round(sc.wpm)) + ' ' + T('report.unitWpm'), T('part.F_paceT'), sh(sc.Fwpm)],
      [T('part.F_pause'), fx(sc.H, 1) + ' / min', T('part.F_pauseT'), sh(sc.Fpause)],
      [T('part.F_filler'), fx(sc.R, 1) + '%', T('part.F_fillerT'), sh(sc.Ffiller)]
    ]) + '<p class="note" style="margin-top:8px">' + esc(T('part.F_avg')) + '</p>') +
    chartBox(T('report.cPace'), 'capPace', 'chPace', T('part.F_paceRead', { n: inBand, total: win.length })) +
    chartBox(T('report.cPause'), 'capPause', 'chPause', longest ? T('part.F_pauseRead', { d: longest.dur.toFixed(1), t: fmtTime(longest.start), h: hes, n: an.pauses.length }) : '') +
    secHtml(T('part.suggest'), tipsHtml(tips));
}
export function partP(s) {
  const sc = s.sc, an = s.an, near = an.words.filter(w => w.status === 'near'), areas = [], tips = [];
  if (sc.Pclar != null && sc.Pclar < 85) areas.push(T('report.areaClarity'));
  if (sc.Ppitch != null && sc.Ppitch < 85) areas.push(T('report.areaPitch'));
  if (near.length) tips.push(T('part.P_tipNear', { n: near.length }));
  if (sc.Rst != null && sc.Rst < ADR.monotone) tips.push(T('part.P_tipMono', { v: fx(sc.Rst, 1) }));
  else if (sc.Ppitch != null && sc.Ppitch < 85) tips.push(T('part.P_tipRange', { v: fx(sc.Rst, 1) }));
  return secHtml(T('part.assess'), '<p>' + esc(T('part.P_' + bandOf(sc.P)) + (areas.length ? ' ' + T('part.P_watch', { areas: areas.join(', ') }) : '')) + '</p>' +
      '<div class="callout">' + esc(T('report.lgNote')) + '</div>') +
    secHtml(T('part.measured'), statRows([T('part.colMeasure'), T('part.colResult'), T('part.colTarget'), T('part.colScore')], [
      [T('part.P_clar'), sc.near == null || sc.N == null ? T('common.na') : sc.near + ' / ' + sc.N, T('part.P_clarT'), sh(sc.Pclar)],
      [T('part.P_pitch'), fx(sc.Rst, 1) + ' ' + T('report.unitSt'), T('part.P_pitchT'), sh(sc.Ppitch)]
    ]) + '<p class="note" style="margin-top:8px">' + esc(T('part.P_avg')) + '</p>' + (hasBase(sc) ? '' : '<p class="note" style="margin-top:6px">' + esc(T('report.noBaseline')) + '</p>')) +
    chartBox(T('report.cPitch'), 'capRepPitch', 'chRepPitch', '') +
    (near.length ? secHtml(T('part.review'), '<p class="note" style="margin-bottom:8px">' + esc(T('part.reviewHint')) + '</p>' + wordChips(near, 16)) : '') +
    secHtml(T('part.suggest'), tipsHtml(tips));
}
export function partS(s) {
  const sc = s.sc, an = s.an, drift = sc.nSent - sc.cosOk, tips = [];
  if (drift) tips.push(T('part.S_tipDrift', { n: drift }));
  return secHtml(T('part.assess'), '<p>' + esc(T('part.S_' + bandOf(sc.S), { n: drift, total: sc.nSent })) + '</p>') +
    secHtml(T('part.measured'), statRows([T('part.colMeasure'), T('part.colTarget'), T('part.colResult')], [
      [T('part.S_ok'), T('part.S_okT'), sc.cosOk + ' / ' + sc.nSent]
    ])) +
    secHtml(T('part.S_listTitle'), '<p class="note" style="margin-bottom:8px">' + esc(T('part.S_listHint')) + '</p><ul class="sentlist">' +
      an.sentences.map((t, i) => { const ok = an.cos[i] != null && an.cos[i] >= ADR.cosine; return '<li><span class="pill ' + (ok ? 'ok' : 'bad') + '">' + fx(an.cos[i], 2) + '</span><span>' + esc(t) + '</span></li>'; }).join('') + '</ul>') +
    secHtml(T('part.suggest'), tipsHtml(tips));
}
export const PART_BODY = { A: partA, F: partF, P: partP, S: partS };
export const PART_CHARTS = { F: s => { drawPace(s); drawPause(s); }, P: s => { drawPitch(s); } };
/* "View details": opens on the weakest scored part (the one most worth reading), Accuracy if none */
export function openDetails() {
  const sc = S.currentSession && S.currentSession.sc; if (!sc) return;
  const scored = Object.keys(PART_KEYS).filter(k => Number.isFinite(sc[k]));
  openPart(scored.length ? scored.reduce((m, k) => (sc[k] < sc[m] ? k : m)) : 'A');
}
/* Show one part in the inline right-hand sliding deck (no modal overlay). */
export function openPart(key) {
  const s = S.currentSession;
  if (!s || s.sc.status !== 'ok' || !PART_BODY[key]) return;
  hideTip();
  const track = $('#repDeckTrack'), ovPane = $('#repScoreOverview'), detPane = $('#repScoreDetail'), panel = $('#mpartPanel');
  const wasDetail = !!(track && track.classList.contains('show-detail'));
  activePartKey = key;
  const v = s.sc[key], b = bandOf(v);
  $$('#mpartTabs [role=tab]').forEach(t => { const on = t.getAttribute('data-part') === key; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; });
  if (panel) panel.setAttribute('aria-labelledby', 'mpartTab' + key);
  const pill = $('#mpartPill');
  if (pill) { pill.className = 'pill ' + (v == null ? 'warn' : BAND_PILL[b]); pill.textContent = v == null ? T('common.na') : sh(v) + ' / 100 · ' + T('part.band_' + b); }
  if ($('#mpartTitle')) $('#mpartTitle').textContent = T('report.' + PART_KEYS[key]);
  if ($('#mpartSub')) $('#mpartSub').textContent = T('part.weight', { w: T('report.w' + key) });
  if ($('#mpartBody')) $('#mpartBody').innerHTML = v == null ? '<p class="note">' + esc(T('eval.naPart')) + '</p>' : PART_BODY[key](s);
  if (ovPane) { ovPane.setAttribute('aria-hidden', 'true'); ovPane.inert = true; }
  if (detPane) { detPane.setAttribute('aria-hidden', 'false'); detPane.inert = false; }
  if (track) track.classList.add('show-detail');
  if (panel) panel.scrollTop = 0;
  if (panel && wasDetail && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    panel.classList.remove('tab-enter');
    void panel.offsetWidth;
    panel.classList.add('tab-enter');
  }
  moveSegPills(wasDetail, detPane);
  if (v != null && PART_CHARTS[key]) PART_CHARTS[key](s);
  fitReportAside();
  if (!wasDetail && $('#repDetailBack')) $('#repDetailBack').focus({ preventScroll: true });
}
export function closePartDetail(focus = true) {
  hideTip();
  const track = $('#repDeckTrack'), ovPane = $('#repScoreOverview'), detPane = $('#repScoreDetail');
  if (track) track.classList.remove('show-detail');
  if (ovPane) { ovPane.setAttribute('aria-hidden', 'false'); ovPane.inert = false; }
  if (detPane) { detPane.setAttribute('aria-hidden', 'true'); detPane.inert = true; }
  fitReportAside();
  if (focus) {
    const btn = $('#repScoreOverview [data-open-part="' + activePartKey + '"]') || $('#repScoreOverview [data-open-part]');
    if (btn && btn.focus) btn.focus({ preventScroll: true });
  }
}
export function tailDeletedIndexes(items) {
  const refs = (items || []).filter(item => item.ref_index != null);
  const last = refs.reduce((n, item) => item.start_s != null ? Math.max(n, item.ref_index) : n, -Infinity);
  return new Set(refs.filter(item => item.status === 'del' && item.ref_index > last).map(item => item.ref_index));
}
export function isTailWord(session, i) {
  const items = session?.raw?.alignment || (session?.an?.words || []).map(w => ({ ref_index: w.i, status: w.status === 'missing' ? 'del' : w.status, start_s: w.start }));
  return tailDeletedIndexes(items).has(i);
}
function showTailAudioError() {
  const error = $('#reportTailAudioError');
  error.textContent = T('report.noTailAudio'); error.classList.add('show');
}
export function seekWord(i) {
  if (isTailWord(S.currentSession, i)) { showTailAudioError(); return; }
  $('#reportTailAudioError').classList.remove('show');
  const words = S.currentSession.an.words, w = words[i];
  let t = w.start;
  if (t == null) { const prev = words.slice(0, w.i).reverse().find(x => x.end != null); t = prev ? prev.end : 0; }
  seekTo(Math.max(0, t - 0.2), w.status !== 'missing');
}

/* ---- charts ---- */
export function drawPace(s) {
  const an = s.an, win = paceWindows(an);
  chart('#chPace', {
    kind: 'line', aria: T('report.cPace'), pts: win.map(w => ({ y: w.wpm, tip: w.label + ' · ' + Math.round(w.wpm) + ' ' + T('report.unitWpm') })), xTick: (p, i) => win[i].label,
    band: { lo: ADR.wpmLo, hi: ADR.wpmHi, label: ADR.wpmLo + '–' + ADR.wpmHi },
    table: { head: [T('chart.time'), T('report.unitWpm')], rows: win.map(w => [w.label, Math.round(w.wpm)]) }
  });
  $('#capPace').textContent = T('report.capPace');
}
export function drawPause(s) {
  const an = s.an, hesN = an.pauses.filter(p => p.kind !== 'natural').length;
  $('#capPause').textContent = T('report.capPause', { n: an.pauses.length, h: hesN });
  const pc = { natural: '#8A94A6', hesitation: 'var(--warn-mark)', forgot: 'var(--bad)' };
  chart('#chPause', {
    kind: 'bar', xNum: true, xMin: 0, xMax: an.dur, barW: 8, yMin: 0, aria: T('report.cPause'), fmtY: v => v.toFixed(1),
    pts: an.pauses.map(p => ({ x: p.start, y: p.dur, color: pc[p.kind], tip: fmtTime(p.start) + ' · ' + p.dur.toFixed(1) + ' s · ' + T(p.kind === 'natural' ? 'report.pauseNatural' : p.kind === 'forgot' ? 'report.pauseForgot' : 'report.pauseHes') })),
    xTick: p => fmtTime(p.x),
    legend: [{ label: T('report.lgNatural'), color: pc.natural }, { label: T('report.lgHesitation'), color: pc.hesitation }, { label: T('report.lgForgot'), color: pc.forgot }],
    table: { head: [T('chart.time'), T('chart.value'), T('chart.type')], rows: an.pauses.map(p => [fmtTime(p.start), p.dur.toFixed(1) + ' s', T(p.kind === 'natural' ? 'report.pauseNatural' : p.kind === 'forgot' ? 'report.pauseForgot' : 'report.pauseHes')]) }
  });
}
export function drawPitch(s) {
  const an = s.an, sc = s.sc, sp = an.words.filter(w => w.start != null && w.f0 != null);
  $('#capRepPitch').textContent = T('report.capPitch', { r: fx(sc.Rst, 1) });
  if (!sp.length) { $('#capRepPitch').textContent = T('eval.noPitch'); $('#chRepPitch').innerHTML = ''; $('#chRepPitch')._spec = null; return; }
  chart('#chRepPitch', {
    kind: 'line', xNum: true, xMin: 0, xMax: an.dur, aria: T('report.cPitch'), endLabel: false, ref: { y: 0 }, fmtY: v => v.toFixed(0),
    pts: sp.map(w => ({ x: w.start, y: w.f0, tip: fmtTime(w.start) + ' · ' + w.f0.toFixed(1) + ' ' + T('report.unitSt') })),
    xTick: (p, i) => (i % 8 === 0 ? fmtTime(p.x) : ''),
    table: { head: [T('chart.time'), T('report.unitSt')], rows: sp.map(w => [fmtTime(w.start), w.f0.toFixed(1)]) }
  });
}
export function drawVolume(s) {
  const an = s.an, sp = an.words.filter(w => w.start != null && w.vol != null);
  // A compact (older) session keeps no per-word loudness, so the whole box is left out instead of an empty chart.
  $('#volBox').hidden = !!s.compact && !sp.length;
  if (!sp.length) { $('#volRead').textContent = T('eval.noVol'); $('#chVol').innerHTML = ''; $('#chVol')._spec = null; return; }
  const hiW = sp.reduce((m, w) => (w.vol > m.vol ? w : m)), loW = sp.reduce((m, w) => (w.vol < m.vol ? w : m));
  $('#volRead').textContent = T('report.volRead', { tHi: fmtTime(hiW.start), hi: hiW.vol.toFixed(0), tLo: fmtTime(loW.start), lo: loW.vol.toFixed(0), r: (hiW.vol - loW.vol).toFixed(0) });
  chart('#chVol', {
    kind: 'line', xNum: true, xMin: 0, xMax: an.dur, aria: T('report.cVol'), endLabel: false, fmtY: v => v.toFixed(0),
    pts: sp.map(w => ({ x: w.start, y: w.vol, tip: fmtTime(w.start) + ' · ' + w.vol.toFixed(0) + ' ' + T('report.unitDb') })),
    xTick: (p, i) => (i % 8 === 0 ? fmtTime(p.x) : ''),
    table: { head: [T('chart.time'), T('report.unitDb')], rows: sp.map(w => [fmtTime(w.start), w.vol.toFixed(0)]) }
  });
}
/* playback: real <audio> when the session has audioUrl (evaluated recording), otherwise the old simulated clock (sample sessions) */
export let PA = null;
let playRate = 1;
export function togglePlaySpeed() {
  playRate = playRate === 1 ? 0.85 : 1;
  if (PA) PA.playbackRate = playRate;
  if ($('#playSpeed')) $('#playSpeed').textContent = playRate === 1 ? '1x' : '0.85x';
}
export const hasAudio = () => !!(PA && S.currentSession && S.currentSession.audioUrl && PA._url === S.currentSession.audioUrl);
export function bindPlayerAudio(s) {
  closeWordCoach(false);
  if (!PA) {
    PA = new Audio(); PA.preload = 'auto';
    PA.addEventListener('loadedmetadata', () => { if (!Number.isFinite(PA.duration)) { PA._fix = true; PA.currentTime = 1e101; } });   // MediaRecorder webm has no duration: force the browser to scan to the end (UNTESTED trick)
    PA.addEventListener('timeupdate', () => {
      if (PA._fix) { PA._fix = false; PA.currentTime = 0; return; }
      if (hasAudio()) { S.play.t = PA.currentTime; updatePlayer(); }
    });
    PA.addEventListener('ended', () => { S.play.on = false; if (hasAudio()) { S.play.t = S.currentSession.an.dur; updatePlayer(); } });
    PA.addEventListener('pause', () => { if (hasAudio()) { S.play.on = false; updatePlayer(); } });
  }
  PA.pause(); PA._fix = false;
  if (s && s.audioUrl) { if (PA._url !== s.audioUrl) { PA._url = s.audioUrl; PA.src = s.audioUrl; } }
  else if (PA._url) { PA._url = null; PA.removeAttribute('src'); PA.load(); }
}
export function revokeAudio(s) {
  if (!s || !s.audioUrl) return;
  if (PA && PA._url === s.audioUrl) { PA.pause(); PA._url = null; PA.removeAttribute('src'); PA.load(); }
  if (s.audioUrl.startsWith('blob:')) URL.revokeObjectURL(s.audioUrl);   // signed URLs from the server are not ours to revoke
  s.audioUrl = null;
}
export function stopPlayback() { if (S.play.iv) clearInterval(S.play.iv); S.play.iv = null; S.play.on = false; if (PA && !PA.paused) PA.pause(); if ($('#playBtn')) updatePlayer(); }
export function updatePlayer() {
  const s = S.currentSession; if (!s || !s.an) return;
  const dur = s.an.dur, t = Math.min(S.play.t, dur);
  $('#seek').max = Math.round(dur * 10); $('#seek').value = Math.round(t * 10);
  $('#seek').setAttribute('aria-valuetext', fmtTime(t) + ' / ' + fmtTime(dur));
  $('#playTime').textContent = fmtTime(t) + ' / ' + fmtTime(dur);
  $('#playBtn').innerHTML = S.play.on ? IC.pause : IC.play;
  $('#playBtn').setAttribute('aria-label', T(S.play.on ? 'common.pause' : 'common.play'));
  const cur = s.an.words.find(w => w.status !== 'missing' && w.start <= t && t < w.end);
  $$('#transcriptView .w.now').forEach(e => e.classList.remove('now'));
  if (cur) {
    const el = $('#transcriptView [data-i="' + cur.i + '"]');
    if (el) {
      el.classList.add('now');
      // Follow the spoken word only when it changes, and never after the user scrolled away during this playback.
      if (S.play.on && !followPaused && cur.i !== followedWord && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
      followedWord = cur.i;
    }
  }
}
/* Auto-follow during playback stops as soon as the user scrolls by hand; Play or a seek turns it back on. */
let followPaused = false, followedWord = null;
function pauseFollow() { if (S.play.on) followPaused = true; }
['wheel', 'touchmove'].forEach(ev => window.addEventListener(ev, pauseFollow, { passive: true }));
window.addEventListener('keydown', e => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key) && !e.target.closest('input, textarea, button, [role=slider]')) pauseFollow(); });
window.addEventListener('pointerdown', e => { if (e.target === document.documentElement || e.clientX >= document.documentElement.clientWidth) pauseFollow(); });   // the page scrollbar
export function startPlayback() {
  const s = S.currentSession; if (!s) return;
  followPaused = false;
  if (hasAudio()) {
    PA.playbackRate = playRate;
    if (S.play.t >= s.an.dur - 0.05) { S.play.t = 0; PA.currentTime = 0; }
    S.play.on = true; PA.play().catch(() => { S.play.on = false; updatePlayer(); }); updatePlayer(); return;
  }
  if (S.play.t >= s.an.dur) S.play.t = 0;
  S.play.on = true;
  S.play.iv = setInterval(() => {
    S.play.t += 0.1 * playRate;
    if (S.play.t >= s.an.dur) { S.play.t = s.an.dur; stopPlayback(); }
    updatePlayer();
  }, 100);
  updatePlayer();
}
export function seekTo(t, play) { $('#reportTailAudioError')?.classList?.remove('show'); followPaused = false; stopPlayback(); S.play.t = Math.max(0, t); if (hasAudio()) PA.currentTime = S.play.t; if (play) startPlayback(); else updatePlayer(); }
export function onTxClick(e) {
  const sb = e.target.closest('.wc-sent-btn'), tb = e.target.closest('.tx-time'), wb = e.target.closest('.w[data-i]');
  if (sb) { openSentenceCoach(+sb.dataset.si, sb); return; }
  if (tb) { seekTo(parseFloat(tb.getAttribute('data-t0')), true); return; }
  if (wb && S.currentSession) { const i = +wb.getAttribute('data-i'); closeWordCoach(false); seekWord(i); if (!isTailWord(S.currentSession, i)) openWordCoach(i, wb); }
}

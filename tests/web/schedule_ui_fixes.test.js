'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

/* Minimal DOM harness to exercise src/web/static/js/screens/schedule.js directly in Node. */
function makeClassList(el) {
  const set = new Set();
  const sync = () => { el._className = [...set].join(' '); };
  return {
    add(...names) { names.forEach(n => { if (n) set.add(n); }); sync(); },
    remove(...names) { names.forEach(n => set.delete(n)); sync(); },
    toggle(name, force) {
      const on = force === undefined ? !set.has(name) : !!force;
      if (on) set.add(name); else set.delete(name);
      sync();
      return on;
    },
    contains(name) { return set.has(name); },
    _resetFrom(cls) { set.clear(); String(cls || '').split(/\s+/).filter(Boolean).forEach(n => set.add(n)); sync(); }
  };
}

const byId = new Map();
function createEl(tag) {
  const attrs = new Map();
  const listeners = new Map();
  const el = {
    tagName: String(tag).toUpperCase(),
    _id: '',
    _className: '',
    _value: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
    disabled: false,
    tabIndex: 0,
    maxLength: 524288,
    type: '',
    title: '',
    parentElement: null,
    children: [],
    dataset: {},
    style: {
      setProperty(k, v) { this[k] = v; },
      removeProperty(k) { delete this[k]; }
    },
    get id() { return this._id; },
    set id(v) {
      if (this._id && byId.get(this._id) === this) byId.delete(this._id);
      this._id = String(v || '');
      if (this._id) byId.set(this._id, this);
    },
    get className() { return this._className; },
    set className(v) { this.classList._resetFrom(v); },
    get value() { return this._value; },
    set value(v) { this._value = String(v ?? ''); },
    get firstElementChild() { return this.children[0] || null; },
    get lastChild() { return this.children[this.children.length - 1] || null; },
    get isConnected() { return true; },
    clientHeight: 200,
    clientWidth: 600,
    scrollWidth: 600,
    scrollTop: 0,
    offsetTop: 0,
    offsetHeight: 24,
    offsetWidth: 200,
    setAttribute(k, v) {
      const val = String(v);
      attrs.set(k, val);
      if (k === 'id') this.id = val;
      if (k === 'class') this.className = val;
      if (k === 'hidden') this.hidden = true;
    },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); if (k === 'hidden') this.hidden = false; },
    append(...nodes) {
      for (const raw of nodes) {
        const node = typeof raw === 'string' ? { tagName: '#TEXT', textContent: raw, parentElement: this, children: [] } : raw;
        if (!node) continue;
        if (node.parentElement && node.parentElement.children) {
          const idx = node.parentElement.children.indexOf(node);
          if (idx >= 0) node.parentElement.children.splice(idx, 1);
        }
        node.parentElement = this;
        this.children.push(node);
      }
    },
    appendChild(node) { this.append(node); return node; },
    replaceChildren(...nodes) {
      this.children.forEach(c => { c.parentElement = null; });
      this.children = [];
      this.append(...nodes);
    },
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    },
    add(option) {
      this.append(option);
      if (!this._value) this._value = option.value;
    },
    reset() {
      const walk = node => {
        if (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA') node._value = '';
        (node.children || []).forEach(walk);
      };
      walk(this);
    },
    requestSubmit() {
      if (typeof this.onsubmit === 'function') return this.onsubmit({ preventDefault() {} });
    },
    focus() { globalThis.document.activeElement = this; },
    click() {
      if (this.disabled) return;
      if (typeof this.onclick === 'function') this.onclick({ preventDefault() {}, stopPropagation() {}, target: this });
      (listeners.get('click') || []).forEach(fn => fn({ preventDefault() {}, stopPropagation() {}, target: this }));
    },
    scrollIntoView() {},
    animate() { return { cancel() {}, finished: Promise.resolve() }; },
    getAnimations() { return []; },
    getBoundingClientRect() { return { top: 0, bottom: 400, left: 0, right: 400, width: 240, height: 24 }; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    contains(target) {
      for (let cur = target; cur; cur = cur.parentElement) if (cur === this) return true;
      return false;
    },
    closest(selector) {
      for (let cur = this; cur; cur = cur.parentElement) if (matchesSelector(cur, selector)) return cur;
      return null;
    },
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
    querySelectorAll(selector) {
      const out = [];
      const visit = node => {
        for (const child of node.children || []) {
          if (child.tagName && child.tagName !== '#TEXT') {
            if (matchesSelector(child, selector)) out.push(child);
            visit(child);
          }
        }
      };
      visit(this);
      return out;
    }
  };
  el.classList = makeClassList(el);
  return el;
}

function matchesSelector(el, selector) {
  return selector.split(',').map(s => s.trim()).some(sel => {
    if (!sel) return false;
    // Handle compound selectors used in schedule.js: tag, #id, .cls, [attr="val"], [attr]
    const tokens = sel.match(/(#[A-Za-z0-9_-]+|\.[A-Za-z0-9_-]+|\[[^\]]+\]|[A-Za-z0-9_-]+)/g) || [];
    return tokens.length > 0 && tokens.every(tok => {
      if (tok[0] === '#') return el.id === tok.slice(1);
      if (tok[0] === '.') return el.classList && el.classList.contains(tok.slice(1));
      if (tok[0] === '[') {
        const inner = tok.slice(1, -1);
        const eq = inner.indexOf('=');
        if (eq < 0) {
          if (inner === 'disabled') return !!el.disabled;
          return el.getAttribute(inner) !== null || inner in el.dataset;
        }
        const attr = inner.slice(0, eq).trim();
        const expected = inner.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        if (attr === 'type') return (el.type || el.getAttribute('type')) === expected;
        if (attr.startsWith('data-')) {
          const camel = attr.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          return String(el.dataset[camel] ?? el.getAttribute(attr) ?? '') === expected;
        }
        return el.getAttribute(attr) === expected;
      }
      if (tok.includes(':not(:disabled)')) return !el.disabled;
      return el.tagName === tok.toUpperCase();
    });
  });
}

function buildScheduleDom() {
  byId.clear();
  const root = createEl('body');

  const screen = createEl('section'); screen.id = 'screenSchedule'; screen.classList.add('active');
  const schError = createEl('div'); schError.id = 'schError'; schError.hidden = true;
  const schErrorText = createEl('span'); schErrorText.id = 'schErrorText';
  const schErrorRetry = createEl('button'); schErrorRetry.id = 'schErrorRetry';
  schError.append(schErrorText, schErrorRetry);

  const panel = createEl('div'); panel.className = 'sch-panel';
  const viewToggle = createEl('div'); viewToggle.id = 'schViewToggle';
  const prev = createEl('button'); prev.id = 'schPrev';
  const next = createEl('button'); next.id = 'schNext';
  const monthWrap = createEl('div'); monthWrap.className = 'sch-month-wrap';
  const monthBtn = createEl('button'); monthBtn.id = 'schMonth';
  const monthLive = createEl('span'); monthLive.id = 'schMonthLive';
  const monthPicker = createEl('div'); monthPicker.id = 'schMonthPicker'; monthPicker.hidden = true;
  monthWrap.append(monthBtn, monthPicker);
  const legend = createEl('div'); legend.id = 'schLegend';
  const weekdays = createEl('div'); weekdays.id = 'schWeekdays';
  const grid = createEl('div'); grid.id = 'schGrid';
  const week = createEl('div'); week.id = 'schWeek'; week.hidden = true;
  const empty = createEl('p'); empty.id = 'schEmpty';
  panel.append(viewToggle, prev, next, monthWrap, monthLive, legend, weekdays, grid, week, empty);
  screen.append(schError, panel);

  const todayPanel = createEl('section'); todayPanel.id = 'schTodayPanel';

  const drawer = createEl('div'); drawer.id = 'schDayDrawer';
  const drawerBox = createEl('div'); drawerBox.className = 'box';
  const dayTitle = createEl('h2'); dayTitle.id = 'schDayTitle';
  const dayList = createEl('div'); dayList.id = 'schDayList';
  const dayNew = createEl('button'); dayNew.id = 'schDayNew';
  drawerBox.append(dayTitle, dayList, dayNew);
  drawer.append(drawerBox);

  const modal = createEl('div'); modal.id = 'schEventModal'; modal.className = 'mbg';
  const box = createEl('div'); box.className = 'box sch-form';
  const eventTitle = createEl('h2'); eventTitle.id = 'schEventTitle';
  const eventZone = createEl('p'); eventZone.id = 'schEventZone'; eventZone.hidden = true;
  const form = createEl('form'); form.id = 'schForm';

  const makePicker = (pickerId, btnId, popupId) => {
    const wrap = createEl('div'); wrap.id = pickerId;
    const btn = createEl('button'); btn.id = btnId; btn.type = 'button';
    const pop = createEl('div'); pop.id = popupId; pop.className = 'sch-popover'; pop.hidden = true;
    wrap.append(btn, pop);
    return wrap;
  };
  const datePicker = makePicker('schDatePicker', 'schDate', 'schDatePopup');
  const allDay = createEl('button'); allDay.id = 'schAllDay'; allDay.setAttribute('aria-checked', 'false');
  const timeLabel = createEl('label'); timeLabel.id = 'schTimeLabel';
  const timePicker = makePicker('schTimePicker', 'schTime', 'schTimePopup');
  const lockNote = createEl('p'); lockNote.id = 'schLockNote'; lockNote.hidden = true;

  const length = createEl('select'); length.id = 'schLength'; length.setAttribute('aria-describedby', 'schLengthError');
  const category = createEl('select'); category.id = 'schCategory'; category.setAttribute('aria-describedby', 'schCategoryError');
  const scriptSeg = createEl('div'); scriptSeg.id = 'schScript';
  const scriptHelp = createEl('p'); scriptHelp.id = 'schScriptHelp'; scriptHelp.hidden = true;
  const savedField = createEl('div'); savedField.id = 'schSavedField'; savedField.hidden = true;
  const savedSelect = createEl('select'); savedSelect.id = 'schSavedSelect';
  const savedStatus = createEl('p'); savedStatus.id = 'schSavedStatus';
  const savedRetry = createEl('button'); savedRetry.id = 'schSavedRetry'; savedRetry.hidden = true;
  savedField.append(savedSelect, savedStatus, savedRetry);

  const colorSeg = createEl('div'); colorSeg.id = 'schColor';
  const note = createEl('textarea'); note.id = 'schNote';
  const noteCount = createEl('div'); noteCount.id = 'schNoteCount';

  const editRepeat = createEl('p'); editRepeat.id = 'schEditRepeat'; editRepeat.hidden = true;
  const repeatFields = createEl('div'); repeatFields.id = 'schRepeatFields';
  const repeatSeg = createEl('div'); repeatSeg.id = 'schRepeat';
  const daysFieldset = createEl('fieldset'); daysFieldset.id = 'schDays'; daysFieldset.hidden = true;
  const dayChecks = createEl('div'); dayChecks.id = 'schDayChecks';
  daysFieldset.append(dayChecks);

  const endsField = createEl('div'); endsField.id = 'schEndsField'; endsField.hidden = true;
  const endsSeg = createEl('div'); endsSeg.id = 'schEnds';
  const untilField = createEl('div'); untilField.id = 'schUntilField'; untilField.hidden = true;
  const untilPicker = makePicker('schUntilPicker', 'schUntil', 'schUntilPopup');
  untilField.append(untilPicker);
  const countField = createEl('div'); countField.id = 'schCountField'; countField.hidden = true;
  const countInput = createEl('input'); countInput.id = 'schCount'; countInput.type = 'number'; countInput.value = '1';
  countField.append(countInput);
  const untilSummary = createEl('p'); untilSummary.id = 'schUntilSummary';
  endsField.append(endsSeg, untilField, countField, untilSummary);
  repeatFields.append(repeatSeg, daysFieldset, endsField);

  const reminder = createEl('p'); reminder.id = 'schReminder';
  const modalError = createEl('p'); modalError.id = 'schModalError'; modalError.className = 'ferr';

  const errorIds = ['Start', 'Length', 'Category', 'Script', 'Color', 'Note', 'Repeat', 'Days', 'Until', 'Count'];
  const fieldErrs = errorIds.map(k => { const d = createEl('div'); d.id = 'sch' + k + 'Error'; d.className = 'ferr'; return d; });

  const actions = createEl('div'); actions.className = 'actions sch-form-actions';
  const delBtn = createEl('button'); delBtn.id = 'schDelete'; delBtn.type = 'button';
  const submitBtn = createEl('button'); submitBtn.id = 'schSave'; submitBtn.type = 'submit';
  actions.append(delBtn, submitBtn);

  form.append(
    datePicker, allDay, timeLabel, timePicker, lockNote,
    length, category, scriptSeg, scriptHelp, savedField, colorSeg, note, noteCount,
    editRepeat, repeatFields, reminder, ...fieldErrs, modalError, actions
  );
  box.append(eventTitle, eventZone, form);
  modal.append(box);

  root.append(screen, todayPanel, drawer, modal);
  return root;
}

const rootDir = path.join(__dirname, '../../src/web/static/js');
const fileUrl = rel => pathToFileURL(path.join(rootDir, rel)).href;
const inlineModule = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');

let scheduleModulePromise;
function loadScheduleScreen() {
  if (scheduleModulePromise) return scheduleModulePromise;
  const root = buildScheduleDom();
  const storageMap = new Map();
  globalThis.setInterval = () => 0;
  globalThis.requestAnimationFrame = fn => { fn(); return 1; };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.getComputedStyle = () => ({ paddingTop: '0', paddingBottom: '0', rowGap: '0', marginTop: '0', marginBottom: '0' });
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  globalThis.Option = function Option(text, value) {
    const o = createEl('option'); o.textContent = text; o.value = value; return o;
  };
  globalThis.matchMedia = () => ({ matches: true });
  globalThis.window = {
    innerWidth: 1024,
    scrollY: 0,
    matchMedia: globalThis.matchMedia,
    localStorage: {
      getItem: k => storageMap.has(k) ? storageMap.get(k) : null,
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: k => storageMap.delete(k)
    },
    addEventListener() {},
    removeEventListener() {}
  };
  globalThis.document = {
    documentElement: root,
    body: root,
    activeElement: root,
    createElement: createEl,
    createElementNS: (_, tag) => createEl(tag),
    createTextNode: text => ({ tagName: '#TEXT', textContent: text, parentElement: null, children: [] }),
    getElementById: id => byId.get(id) || null,
    querySelector: sel => root.querySelector(sel),
    querySelectorAll: sel => root.querySelectorAll(sel),
    addEventListener() {}
  };

  globalThis.__schMocks = {
    scheduleState: { events: [], done: {}, reminders: {} },
    ensureRangeResult: { ok: true },
    createResult: { ok: true, data: {} },
    editResult: { ok: true, data: {} },
    deleteResult: { ok: true, data: null },
    createdPayloads: [],
    editedCalls: [],
    deletedCalls: [],
    toasts: [],
    lastConfirm: null
  };

  const stateUrl = fileUrl('state.js');
  const i18nUrl = fileUrl('i18n.js');
  const scheduleApiSource = fs.readFileSync(path.join(rootDir, 'schedule/schedule_api.js'), 'utf8')
    .replace("'../api.js'", `'${inlineModule('export const api = async () => ({}); export const readJson = async () => ({});')}'`)
    .replace("'../sync.js'", `'${inlineModule('export const syncWrite = async () => ({ ok: true, status: 200, json: {} });')}'`);
  const realScheduleApiUrl = inlineModule(scheduleApiSource);

  const stubs = {
    '../api.js': inlineModule(`export const api = async () => ({ ok: true, json: async () => ({ items: [] }) });`),
    '../nav.js': inlineModule(`export function go() {}`),
    '../ui.js': inlineModule(`
      import { S } from '${stateUrl}';
      export function openModal(id) {
        const el = document.getElementById(id);
        if (el) el.classList.add('show');
        if (!S.modal.includes(id)) S.modal.push(id);
      }
      export function closeModal(id) {
        const el = document.getElementById(id);
        if (el) el.classList.remove('show');
        S.modal = S.modal.filter(x => x !== id);
      }
      export function toast(msg, err) { globalThis.__schMocks.toasts.push({ msg, err: !!err }); }
      export function enhanceSelect() {}
    `),
    '../modals/confirm.js': inlineModule(`
      export function openConfirmDialog(title, msg, okLabel, cb) {
        globalThis.__schMocks.lastConfirm = { title, msg, okLabel, cb };
      }
    `),
    '../schedule/schedule_data.js': inlineModule(`
      let epoch = 1;
      export const cacheEpoch = () => epoch;
      export const invalidate = () => { epoch++; };
      export const getSchedule = () => globalThis.__schMocks.scheduleState;
      export const ensureRange = async () => globalThis.__schMocks.ensureRangeResult;
    `),
    '../schedule/schedule_api.js': inlineModule(`
      export { toServerPayload, changedFields } from '${realScheduleApiUrl}';
      export const createEvent = async payload => {
        globalThis.__schMocks.createdPayloads.push(payload);
        return typeof globalThis.__schMocks.createResult === 'function'
          ? await globalThis.__schMocks.createResult(payload)
          : globalThis.__schMocks.createResult;
      };
      export const editOccurrence = async (id, day, changes, version) => {
        globalThis.__schMocks.editedCalls.push({ id, day, changes, version });
        return typeof globalThis.__schMocks.editResult === 'function'
          ? await globalThis.__schMocks.editResult(id, day, changes, version)
          : globalThis.__schMocks.editResult;
      };
      export const deleteFromOccurrence = async (id, day) => {
        globalThis.__schMocks.deletedCalls.push({ id, day });
        return typeof globalThis.__schMocks.deleteResult === 'function'
          ? await globalThis.__schMocks.deleteResult(id, day)
          : globalThis.__schMocks.deleteResult;
      };
    `),
    '../sync.js': inlineModule(`export const chooseVersion = async () => 'theirs';`),
    '../schedule/schedule_checkin.js': inlineModule(`
      export function startCheckIn() {}
      export function configureCheckIn() {}
    `),
    '../schedule/schedule_script.js': fileUrl('schedule/schedule_script.js'),
    '../i18n.js': i18nUrl,
    '../state.js': stateUrl,
    '../schedule/schedule_model.js': fileUrl('schedule/schedule_model.js'),
    '../schedule/schedule_store.js': fileUrl('schedule/schedule_store.js'),
    '../schedule/schedule_view.js': fileUrl('schedule/schedule_view.js')
  };

  let source = fs.readFileSync(path.join(rootDir, 'screens/schedule.js'), 'utf8');
  for (const [spec, target] of Object.entries(stubs)) {
    source = source.replaceAll(`'${spec}'`, `'${target}'`);
  }
  scheduleModulePromise = Promise.all([
    import(inlineModule(source)),
    import(stateUrl),
    import(i18nUrl)
  ]).then(([sch, stateMod, i18nMod]) => {
    stateMod.S.user = { id: 'u-test' };
    stateMod.S.screen = 'schedule';
    stateMod.RENDER.schedule();
    return { sch, S: stateMod.S, RENDER: stateMod.RENDER, T: i18nMod.T };
  });
  return scheduleModulePromise;
}

function futureDayKey(daysAhead) {
  const d = new Date(Date.now() + daysAhead * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('UI-DEFECT-04: non-field submit and delete errors render inside #schModalError while modal is open', async () => {
  const { sch, T } = await loadScheduleScreen();
  const mocks = globalThis.__schMocks;
  const modal = byId.get('schEventModal');
  const modalErr = byId.get('schModalError');
  const pageErr = byId.get('schError');
  const form = byId.get('schForm');

  pageErr.hidden = true;
  sch.openTodayEvent();
  assert.equal(modal.classList.contains('show'), true);
  assert.equal(modalErr.textContent, '');
  assert.equal(modalErr.classList.contains('show'), false);

  // Set valid future date & time so client validation passes
  const tomorrow = futureDayKey(2);
  byId.get('schDate').value = tomorrow;
  byId.get('schTime').value = '19:00';

  for (const [failure, expectedKey] of [
    [{ ok: false, status: 500, code: undefined }, 'schedule.errServer'],
    [{ ok: false, status: 503, code: 'storage_unavailable' }, 'schedule.errServer'],
    [{ ok: false, status: 0, code: 'network' }, 'schedule.errNetwork'],
    [{ ok: false, status: 429, code: 'rate_limited' }, 'schedule.errRateLimited'],
    [{ ok: false, status: 422, code: 'validation_failed', fields: { unknown_server_field: 'invalid' } }, 'schedule.errServer']
  ]) {
    mocks.createResult = failure;
    await form.onsubmit({ preventDefault() {} });
    assert.equal(modalErr.textContent, T(expectedKey));
    assert.equal(modalErr.classList.contains('show'), true);
    assert.equal(pageErr.hidden, true, 'page-level #schError must remain hidden behind modal backdrop');
  }

  // Re-opening modal clears #schModalError
  sch.openTodayEvent();
  assert.equal(modalErr.textContent, '');
  assert.equal(modalErr.classList.contains('show'), false);

  // Submitting clears #schModalError at start of onsubmit before awaiting server
  let observedDuringSubmit = null;
  modalErr.textContent = 'stale error';
  modalErr.classList.add('show');
  byId.get('schDate').value = tomorrow;
  byId.get('schTime').value = '19:00';
  mocks.createResult = async () => {
    observedDuringSubmit = { text: modalErr.textContent, shown: modalErr.classList.contains('show') };
    return { ok: true, data: {} };
  };
  await form.onsubmit({ preventDefault() {} });
  assert.deepEqual(observedDuringSubmit, { text: '', shown: false });
  assert.equal(modal.classList.contains('show'), false);

  // When modal is NOT open, non-field calendar load errors still show #schError banner
  mocks.ensureRangeResult = { ok: false, code: 'network' };
  await sch.openScheduleLink({ eventId: 'e-missing', day: tomorrow });
  assert.equal(pageErr.hidden, false);
  assert.equal(byId.get('schErrorText').textContent, T('schedule.errNetwork'));
  mocks.ensureRangeResult = { ok: true };
  pageErr.hidden = true;
});

test('UI-DEFECT-04: #schDelete clears #schModalError before apiDelete and routes delete errors into #schModalError', async () => {
  const { sch, T } = await loadScheduleScreen();
  const mocks = globalThis.__schMocks;
  const startDay = futureDayKey(5);
  const event = {
    id: 'ev-del-1',
    version: 1,
    date: startDay,
    time: '18:00',
    all_day: false,
    duration_min: 10,
    category: 'any',
    color: 'lime',
    script: { kind: 'free' },
    note: '',
    recurrence: { kind: 'none', days: [], end: { kind: 'never' } },
    created_at: 0,
    details_edited_at: null
  };
  mocks.scheduleState = { events: [event], done: {}, reminders: {} };
  await sch.openScheduleLink({ eventId: event.id, day: startDay });

  // Click Edit inside #schDayList
  const editBtn = byId.get('schDayList').querySelectorAll('button').find(b => b.textContent === T('schedule.edit'));
  assert.ok(editBtn, 'expected Edit button in day drawer');
  editBtn.click();

  const modalErr = byId.get('schModalError');
  const pageErr = byId.get('schError');
  pageErr.hidden = true;
  modalErr.textContent = 'previous error';
  modalErr.classList.add('show');

  let clearedBeforeDelete = null;
  mocks.deleteResult = async () => {
    clearedBeforeDelete = { text: modalErr.textContent, shown: modalErr.classList.contains('show') };
    return { ok: false, status: 500, code: 'storage_unavailable' };
  };

  byId.get('schDelete').click();
  assert.ok(mocks.lastConfirm, 'expected confirm dialog for delete');
  await mocks.lastConfirm.cb();

  assert.deepEqual(clearedBeforeDelete, { text: '', shown: false });
  assert.equal(modalErr.textContent, T('schedule.errServer'));
  assert.equal(modalErr.classList.contains('show'), true);
  assert.equal(pageErr.hidden, true);
});

test('UI-DEFECT-06: editing a count-limited recurring event preserves recurrence changes even when matching original series count', async () => {
  const { sch, T } = await loadScheduleScreen();
  const mocks = globalThis.__schMocks;
  const startDay = futureDayKey(3);
  const thirdOccDay = futureDayKey(5); // 2 occurrences before this day -> remainingCount = 5 - 2 = 3

  const recurringEvent = {
    id: 'ev-rec-5',
    version: 4,
    date: startDay,
    time: '18:00',
    all_day: false,
    duration_min: 10,
    category: 'any',
    color: 'lime',
    script: { kind: 'free' },
    note: 'Initial note',
    recurrence: { kind: 'daily', days: [], end: { kind: 'count', count: 5 } },
    created_at: 0,
    details_edited_at: null
  };
  mocks.scheduleState = { events: [recurringEvent], done: {}, reminders: {} };
  mocks.editResult = { ok: true, data: {} };

  const openThirdOccurrenceEditor = async () => {
    await sch.openScheduleLink({ eventId: recurringEvent.id, day: thirdOccDay });
    const editBtn = byId.get('schDayList').querySelectorAll('button').find(b => b.textContent === T('schedule.edit'));
    assert.ok(editBtn);
    editBtn.click();
    assert.equal(byId.get('schCount').value, '3', 'modal initializes #schCount to remainingCount (3)');
  };

  // Case A: User edits only note without touching recurrence (#schCount stays '3') -> recurrence must NOT be in changes
  mocks.editedCalls.length = 0;
  await openThirdOccurrenceEditor();
  byId.get('schNote').value = 'Updated note only';
  await byId.get('schForm').onsubmit({ preventDefault() {} });
  assert.equal(mocks.editedCalls.length, 1);
  assert.deepEqual(mocks.editedCalls[0], {
    id: 'ev-rec-5',
    day: thirdOccDay,
    changes: { note: 'Updated note only' },
    version: 4
  });

  // Case B: User changes #schCount from '3' (remaining) to '5' (happens to equal original event.recurrence.end.count!)
  mocks.editedCalls.length = 0;
  await openThirdOccurrenceEditor();
  byId.get('schCount').value = '5';
  await byId.get('schForm').onsubmit({ preventDefault() {} });
  assert.equal(mocks.editedCalls.length, 1, 'must send PATCH instead of dropping recurrence when new count equals original series count');
  assert.deepEqual(mocks.editedCalls[0], {
    id: 'ev-rec-5',
    day: thirdOccDay,
    changes: { recurrence: { kind: 'daily', days: [], end: { kind: 'count', count: 5 } } },
    version: 4
  });

  // Case C: User changes #schCount from '3' to '4'
  mocks.editedCalls.length = 0;
  await openThirdOccurrenceEditor();
  byId.get('schCount').value = '4';
  await byId.get('schForm').onsubmit({ preventDefault() {} });
  assert.equal(mocks.editedCalls.length, 1);
  assert.deepEqual(mocks.editedCalls[0].changes, {
    recurrence: { kind: 'daily', days: [], end: { kind: 'count', count: 4 } }
  });
});

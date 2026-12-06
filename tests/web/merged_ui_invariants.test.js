import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

/* ---------- Lightweight DOM + IndexedDB harness for real module imports ---------- */
globalThis.__PSA_SKIP_BOOT__ = true;
globalThis.setInterval = () => 0;
globalThis.requestAnimationFrame = cb => { setImmediate(cb); return 1; };
globalThis.cancelAnimationFrame = () => {};
globalThis.scrollTo = () => {};
globalThis.scrollY = 0;
globalThis.innerWidth = 1280;
globalThis.innerHeight = 800;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '', backgroundColor: '', transform: '', overflowY: 'visible', zIndex: '100' });
globalThis.ResizeObserver = class { observe() {} disconnect() {} };

const observers = [];
globalThis.MutationObserver = class {
  constructor(cb) { this.cb = cb; }
  observe(target) { this.target = target; observers.push(this); }
  disconnect() {}
  takeRecords() { return []; }
};

const idbMap = new Map();
globalThis.IDBKeyRange = { bound: (lo, hi) => ({ lo, hi }) };
globalThis.indexedDB = {
  open() {
    const req = {
      result: {
        createObjectStore() {},
        transaction() {
          const tx = {};
          const os = {
            get(key) {
              const r = {};
              queueMicrotask(() => { r.onsuccess?.({ target: { result: idbMap.get(key) } }); });
              return r;
            },
            put(val, key) { idbMap.set(key, val); },
            getAll(range) {
              const r = {};
              const res = [...idbMap.entries()].filter(([k]) => k >= range.lo && k <= range.hi).map(([, v]) => v);
              queueMicrotask(() => { r.onsuccess?.({ target: { result: res } }); });
              return r;
            },
            delete(range) {
              [...idbMap.keys()].filter(k => k >= range.lo && k <= range.hi).forEach(k => idbMap.delete(k));
            }
          };
          tx.objectStore = () => os;
          setImmediate(() => { tx.oncomplete?.(); });
          return tx;
        }
      }
    };
    queueMicrotask(() => { req.onupgradeneeded?.(); req.onsuccess?.(); });
    return req;
  }
};

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...cs) => cs.forEach(c => c && set.add(c)),
    remove: (...cs) => cs.forEach(c => set.delete(c)),
    toggle: (c, force) => {
      const on = force === undefined ? !set.has(c) : !!force;
      if (on) set.add(c); else set.delete(c);
      return on;
    },
    contains: c => set.has(c)
  };
}

const elements = new Map();
function findInTree(root, pred) {
  for (const child of root.children) {
    if (pred(child)) return child;
    const nested = findInTree(child, pred);
    if (nested) return nested;
  }
  return null;
}
function findAllInTree(root, pred, out = []) {
  for (const child of root.children) {
    if (pred(child)) out.push(child);
    findAllInTree(child, pred, out);
  }
  return out;
}

function makeEl(id = '', tag = 'DIV') {
  const attrs = new Map();
  const children = [];
  const el = {
    id,
    tagName: tag,
    hidden: false,
    inert: false,
    disabled: false,
    value: '',
    textContent: '',
    innerHTML: '',
    parentElement: null,
    firstElementChild: null,
    children,
    dataset: {},
    style: { setProperty() {}, removeProperty() {} },
    classList: makeClassList(),
    setAttribute(k, v) {
      attrs.set(k, String(v));
      if (k === 'hidden') this.hidden = true;
      if (k === 'inert') this.inert = true;
    },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) {
      attrs.delete(k);
      if (k === 'hidden') this.hidden = false;
      if (k === 'inert') this.inert = false;
    },
    hasAttribute(k) { return attrs.has(k); },
    appendChild(child) {
      child.parentElement = this;
      children.push(child);
      this.firstElementChild = children[0] || null;
      if (child.id) elements.set(child.id, child);
      return child;
    },
    append(...nodes) {
      nodes.forEach(n => { if (n && typeof n === 'object') this.appendChild(n); });
    },
    replaceChildren(...nodes) {
      children.length = 0;
      this.firstElementChild = null;
      this.append(...nodes);
    },
    remove() {},
    pause() {},
    load() {},
    focus() {},
    click() { if (this.onclick) this.onclick({ preventDefault() {}, stopPropagation() {}, target: this }); },
    addEventListener(type, fn) { this['_on_' + type] = fn; },
    removeEventListener() {},
    getAnimations: () => [],
    animate: () => ({ finished: Promise.resolve(), cancel() {} }),
    getBoundingClientRect: () => ({ top: 0, left: 0, bottom: 40, right: 100, width: 100, height: 40 }),
    contains(other) {
      for (let cur = other; cur; cur = cur.parentElement) if (cur === this) return true;
      return false;
    },
    closest() { return null; },
    querySelector(sel) {
      if (sel === 'span') return children.find(c => c.tagName === 'SPAN') || makeEl('', 'SPAN');
      if (sel.startsWith('.')) return findInTree(this, c => c.classList.contains(sel.slice(1)));
      if (sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
      return getEl(sel);
    },
    querySelectorAll(sel) {
      if (sel.startsWith('.')) return findAllInTree(this, c => c.classList.contains(sel.slice(1)));
      return [];
    }
  };
  Object.defineProperty(el, 'className', {
    get() { return ''; },
    set(v) { el.classList = makeClassList(String(v).split(/\s+/).filter(Boolean)); }
  });
  return el;
}

function getEl(sel) {
  if (!sel) return null;
  if (sel === '#confirmDialog [data-close]') return getEl('#confirmDialogClose');
  const key = sel.startsWith('#') ? sel.slice(1) : sel;
  if (!elements.has(key)) elements.set(key, makeEl(key));
  return elements.get(key);
}

const docBody = makeEl('body', 'BODY');
const docEl = makeEl('html', 'HTML');
docEl.lang = 'en';

globalThis.document = {
  title: '',
  body: docBody,
  documentElement: docEl,
  activeElement: docBody,
  createElement: tag => makeEl('', String(tag).toUpperCase()),
  getElementById: id => getEl('#' + id),
  querySelector: sel => getEl(sel),
  querySelectorAll: () => [],
  addEventListener() {}
};
globalThis.window = globalThis;

// Pre-create #confirmDialog before confirm.js runs its top-level MutationObserver setup
getEl('#confirmDialog');

const { S, RENDER } = await import('../../src/web/static/js/state.js');
const { localCache } = await import('../../src/web/static/js/local_cache.js');
const { saveConsent } = await import('../../src/web/static/js/modals/profile_modal.js');
const {
  confirmDiscardProfile,
  hasUnsavedProfileChanges,
  resetProfileDraft,
  saveProfileInline,
  setupProfileInline
} = await import('../../src/web/static/js/screens/profile.js');

function triggerConfirmOk() {
  const cb = S.confirmCb;
  S.confirmCb = null;
  getEl('#confirmDialog').classList.remove('show');
  if (cb) cb();
}

function triggerConfirmCancel() {
  const dlg = getEl('#confirmDialog');
  dlg.classList.remove('show');
  for (const obs of observers) {
    if (obs.target === dlg) obs.cb();
  }
}

async function waitUntil(pred, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await pred()) return;
    await new Promise(r => setTimeout(r, 10));
  }
  throw new Error('Timed out waiting for condition');
}

/* ---------- 1. Profile inline edit + If-Match / 409 / chooseVersion / localCache / syncWrite ---------- */

test('profile.js preserves inline edit exports, saveConsent in profile_modal.js, and removes #profileModal', () => {
  const html = fs.readFileSync(path.join(ROOT, 'src/web/templates/index.html'), 'utf8');
  assert.doesNotMatch(html, /\bid="profileModal"/, '#profileModal must be removed from index.html');
  assert.match(html, /\bid="screenProfile"/);
  assert.match(html, /\bid="pfEditBtn"/);
  assert.match(html, /\bid="pfSummary"/);
  assert.match(html, /\bid="pfSaveBar"/);
  assert.match(html, /\bid="pfCancel"/);
  assert.match(html, /\bid="pfSave"/);
  assert.match(html, /\bid="pfBaseline"/);

  assert.equal(typeof saveProfileInline, 'function');
  assert.equal(typeof resetProfileDraft, 'function');
  assert.equal(typeof confirmDiscardProfile, 'function');
  assert.equal(typeof saveConsent, 'function');
});

test('saveProfileInline sends If-Match via syncWrite and updates S.profile.version + localCache on 200 OK', async () => {
  idbMap.clear();
  setupProfileInline();

  const user = { id: 'pf-u1', email: 'pf1@example.com', name: 'One' };
  S.user = user;
  S.auth = { access_token: 'tok-pf1', expires_in: 3600, user_id: 'pf-u1' };
  S.apiTopics = {};
  S.profile = { displayName: 'One', gender: 'Female', age: 24, accent: 'American', emailReminders: true, version: 3 };
  S.baselineLoaded = true;
  S.screen = 'profile';
  RENDER.profile();

  const requests = [];
  globalThis.fetch = async (url, opts) => {
    if (url !== '/api/profile' || opts?.method !== 'PATCH') {
      return { ok: false, status: 404, json: async () => null };
    }
    requests.push({ url, method: opts?.method, headers: opts?.headers, body: opts?.body ? JSON.parse(opts.body) : null });
    return {
      ok: true,
      status: 200,
      clone() { return this; },
      json: async () => ({
        id: 'pf-u1',
        email: 'pf1@example.com',
        display_name: 'One Updated',
        gender: 'Female',
        age: 24,
        target_accent: 'American',
        consent_recording: true,
        avatar_url: null,
        version: 4
      })
    };
  };

  getEl('#pfEditBtn').click();
  const nameInp = getEl('#pfInputDisplayName');
  nameInp.value = 'One Updated';
  nameInp.oninput();
  assert.equal(hasUnsavedProfileChanges(), true);

  saveProfileInline();
  assert.equal(hasUnsavedProfileChanges(), false, 'optimistic save resets inline edit mode');
  assert.equal(S.profile.displayName, 'One Updated');

  await waitUntil(() => requests.length === 1 && S.profile.version === 4);
  assert.equal(requests[0].url, '/api/profile');
  assert.equal(requests[0].method, 'PATCH');
  assert.equal(requests[0].headers['If-Match'], '"3"');
  assert.ok(requests[0].headers['Idempotency-Key'], 'syncWrite must attach Idempotency-Key');
  assert.equal(requests[0].body.display_name, 'One Updated');

  await waitUntil(async () => (await localCache.readAll('pf-u1')).profile?.version === 4);
  const cached = await localCache.readAll('pf-u1');
  assert.equal(cached.profile.display_name, 'One Updated');
  assert.equal(cached.profile.version, 4);
});

test('saveProfileInline handles 409 conflict with chooseVersion ("mine" retries, "theirs" applies server copy)', async () => {
  idbMap.clear();
  setupProfileInline();

  const user = { id: 'pf-u2', email: 'pf2@example.com', name: 'Two' };
  S.user = user;
  S.auth = { access_token: 'tok-pf2', expires_in: 3600, user_id: 'pf-u2' };
  S.profile = { displayName: 'Two', gender: null, age: 30, accent: 'British', emailReminders: true, version: 5 };
  S.baselineLoaded = true;
  S.screen = 'profile';
  RENDER.profile();

  // Case A: chooseVersion -> 'mine'
  const patchHeaders = [];
  let attempt = 0;
  globalThis.fetch = async (url, opts) => {
    if (url === '/api/profile' && opts?.method === 'PATCH') {
      attempt++;
      patchHeaders.push(opts.headers['If-Match']);
      if (attempt === 1) {
        return {
          ok: false,
          status: 409,
          clone() { return this; },
          json: async () => ({
            error_code: 'version_conflict',
            latest: {
              id: 'pf-u2', email: 'pf2@example.com', display_name: 'Server Name',
              gender: null, age: 30, target_accent: 'British', consent_recording: true, version: 6
            }
          })
        };
      }
      return {
        ok: true,
        status: 200,
        clone() { return this; },
        json: async () => ({
          id: 'pf-u2', email: 'pf2@example.com', display_name: 'Mine Name',
          gender: null, age: 30, target_accent: 'British', consent_recording: true, version: 7
        })
      };
    }
    return { ok: false, status: 500, json: async () => null };
  };

  getEl('#pfEditBtn').click();
  getEl('#pfInputDisplayName').value = 'Mine Name';
  getEl('#pfInputDisplayName').oninput();
  saveProfileInline();

  await waitUntil(() => typeof S.confirmCb === 'function');
  triggerConfirmOk(); // choose 'mine'

  await waitUntil(() => S.profile.version === 7);
  assert.deepEqual(patchHeaders, ['"5"', '"6"']);
  assert.equal((await localCache.readAll('pf-u2')).profile.version, 7);

  // Case B: chooseVersion -> 'theirs'
  globalThis.fetch = async () => ({
    ok: false,
    status: 409,
    clone() { return this; },
    json: async () => ({
      error_code: 'version_conflict',
      latest: {
        id: 'pf-u2', email: 'pf2@example.com', display_name: 'Remote Winner',
        gender: 'Male', age: 31, target_accent: 'Australian', consent_recording: true, version: 9
      }
    })
  });

  getEl('#pfEditBtn').click();
  getEl('#pfInputDisplayName').value = 'Stale Local';
  getEl('#pfInputDisplayName').oninput();
  saveProfileInline();

  await waitUntil(() => typeof S.confirmCb === 'function');
  triggerConfirmCancel(); // choose 'theirs'

  await waitUntil(() => S.profile.version === 9 && S.profile.displayName === 'Remote Winner');
  const cachedAfterTheirs = await localCache.readAll('pf-u2');
  assert.equal(cachedAfterTheirs.profile.version, 9);
  assert.equal(cachedAfterTheirs.profile.display_name, 'Remote Winner');
});

test('confirmDiscardProfile and resetProfileDraft discard inline edits safely', () => {
  setupProfileInline();
  S.user = { id: 'pf-u3', email: 'pf3@example.com', name: 'Three' };
  S.profile = { displayName: 'Three', gender: null, age: 20, accent: 'American', version: 1 };
  S.baselineLoaded = true;
  S.screen = 'profile';
  RENDER.profile();

  getEl('#pfEditBtn').click();
  getEl('#pfInputDisplayName').value = 'Unsaved Edit';
  getEl('#pfInputDisplayName').oninput();
  assert.equal(hasUnsavedProfileChanges(), true);

  let discarded = false;
  confirmDiscardProfile(() => { discarded = true; });
  assert.equal(typeof S.confirmCb, 'function');
  triggerConfirmOk();

  assert.equal(discarded, true);
  assert.equal(hasUnsavedProfileChanges(), false);

  getEl('#pfEditBtn').click();
  getEl('#pfInputDisplayName').value = 'Another Edit';
  getEl('#pfInputDisplayName').oninput();
  resetProfileDraft();
  assert.equal(hasUnsavedProfileChanges(), false);
});

test('saveProfileInline guards against active-user switch while PATCH is in flight', async () => {
  idbMap.clear();
  setupProfileInline();

  const user1 = { id: 'pf-race-1', email: 'r1@example.com', name: 'Race1' };
  const user2 = { id: 'pf-race-2', email: 'r2@example.com', name: 'Race2' };
  S.user = user1;
  S.auth = { access_token: 'tok-r1', expires_in: 3600, user_id: 'pf-race-1' };
  S.apiTopics = {};
  S.profile = { displayName: 'Race1', gender: null, age: 22, accent: 'American', emailReminders: true, version: 2 };
  S.baselineLoaded = true;
  S.screen = 'profile';
  RENDER.profile();

  let resolvePatch;
  globalThis.fetch = (url, opts) => {
    if (url !== '/api/profile' || opts?.method !== 'PATCH') {
      return Promise.resolve({ ok: false, status: 404, json: async () => null });
    }
    return new Promise(resolve => {
      resolvePatch = payload => resolve(payload);
    });
  };

  // Part A: 400 rollback guard — user switches while PATCH is in flight; user2 state must not be rolled back to user1
  getEl('#pfEditBtn').click();
  getEl('#pfInputDisplayName').value = 'Stale Write';
  getEl('#pfInputDisplayName').oninput();
  saveProfileInline();

  await waitUntil(() => typeof resolvePatch === 'function');
  S.user = user2;
  S.profile = { displayName: 'Race2', gender: null, age: 25, accent: 'British', emailReminders: true, version: 1 };

  resolvePatch({ ok: false, status: 400, clone() { return this; }, json: async () => ({ message: 'bad' }) });
  await new Promise(r => setTimeout(r, 20));

  assert.equal(S.profile.displayName, 'Race2');
  assert.equal(S.user.name, 'Race2');
  assert.equal(S.profile.version, 1);
  assert.equal(await localCache.readAll('pf-race-1'), null);

  // Part B: 409 conflict guard — user switches before 409 settles; chooseVersion must not open
  resolvePatch = null;
  S.confirmCb = null;
  S.user = user1;
  S.profile = { displayName: 'Race1', gender: null, age: 22, accent: 'American', emailReminders: true, version: 2 };
  RENDER.profile();

  getEl('#pfEditBtn').click();
  getEl('#pfInputDisplayName').value = 'Stale Conflict';
  getEl('#pfInputDisplayName').oninput();
  saveProfileInline();

  await waitUntil(() => typeof resolvePatch === 'function');
  S.user = user2;
  S.profile = { displayName: 'Race2', gender: null, age: 25, accent: 'British', emailReminders: true, version: 1 };

  resolvePatch({
    ok: false,
    status: 409,
    clone() { return this; },
    json: async () => ({
      error_code: 'version_conflict',
      latest: { id: 'pf-race-1', email: 'r1@example.com', display_name: 'Remote1', version: 5 }
    })
  });
  await new Promise(r => setTimeout(r, 20));

  assert.equal(S.confirmCb, null, 'stale 409 after user switch must not open chooseVersion');
  assert.equal(S.profile.displayName, 'Race2');
  assert.equal(await localCache.readAll('pf-race-1'), null);
});

/* ---------- 2. index.html & screens.css Script Studio + Draft Canvas + z-index invariants ---------- */

test('index.html preserves Script Studio split-pane Draft Canvas and Feedback buttons', () => {
  const html = fs.readFileSync(path.join(ROOT, 'src/web/templates/index.html'), 'utf8');

  // Split-pane workspace, resizer, and aside #scriptReader (no modal #scriptReader)
  assert.doesNotMatch(html, /<div class="mbg"[^>]*id="scriptReader"/, 'old #scriptReader modal must be removed');
  assert.match(html, /<div class="studio" id="studioWorkspace">/);
  assert.match(html, /<div class="studio-resizer" id="studioResizer" role="separator" aria-orientation="vertical" tabindex="0"/);
  assert.match(html, /<aside class="studio-draft-pane" id="scriptReader" role="region" aria-labelledby="mrTitle" hidden>/);

  // Feedback buttons: #savedMenuFbBtn in #studioSavedMenu, #readerFbBtn in #mrTools, and #composerFbBtn outside #composerSetupRow
  const savedMenuMatch = html.match(/<div class="studio-saved-menu" id="studioSavedMenu"[\s\S]*?<\/div>\s*<\/div>\s*<div class="studio-bar-right">/);
  assert.ok(savedMenuMatch, '#studioSavedMenu container exists');
  assert.match(savedMenuMatch[0], /\bid="savedMenuFbBtn"/, '#savedMenuFbBtn lives inside #studioSavedMenu');

  const readerMatch = html.match(/<aside class="studio-draft-pane" id="scriptReader"[\s\S]*?<\/aside>/);
  assert.ok(readerMatch, '#scriptReader aside exists');
  assert.match(readerMatch[0], /\bid="mrTools"[\s\S]*\bid="readerFbBtn"/, '#readerFbBtn lives inside #mrTools of #scriptReader');

  const composerMatch = html.match(/<div class="composer" id="studioComposer">([\s\S]*?)<div class="row composer-setup" id="composerSetupRow">([\s\S]*?)<\/div>/);
  assert.ok(composerMatch, '#studioComposer and #composerSetupRow exist');
  assert.match(composerMatch[1], /\bid="composerFbBtn"/, '#composerFbBtn is a direct child of #studioComposer before #composerSetupRow');
  assert.doesNotMatch(composerMatch[2], /\bid="composerFbBtn"/, '#composerFbBtn must NOT be inside #composerSetupRow');
});

test('screens.css preserves locked composer hiding, <=960px Draft Canvas z-index 45, and .ev-dock 60 / .mbg 100', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src/web/static/css/screens.css'), 'utf8');

  assert.match(css, /#screenScriptStudio\s+\.composer\.is-locked\s+\.composer-setup\s*\{\s*display:\s*none\s*!important;\s*\}/);

  assert.match(
    css,
    /@media\s*\(max-width:\s*960px\)\s*\{[^@]*?#screenScriptStudio\s+\.studio-draft-pane\.open\s*\{[^}]*z-index:\s*45\b/,
    '.studio-draft-pane.open keeps z-index: 45 at <= 960px'
  );

  assert.match(css, /\.ev-dock\s*\{[^}]*z-index:\s*60\b/);
  assert.match(css, /\.mbg\s*\{[^}]*z-index:\s*100\b/);
  assert.match(css, /#screenScriptStudio\s+\.composer\s+\.fb-btn\.composer-fb\s*\{[^}]*position:\s*absolute;[^}]*top:\s*10px;[^}]*right:\s*10px;/);
  assert.match(css, /#screenScriptStudio\s+\.composer\s+\.composer-fold\s*\{[^}]*top:\s*10px;[^}]*right:\s*46px;[^}]*transform:\s*none;/);
});

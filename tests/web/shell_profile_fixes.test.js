import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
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
globalThis.MutationObserver = class { observe() {} disconnect() {} takeRecords() { return []; } };
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.FormData = class {
  constructor() { this.entries = []; }
  append(k, v) { this.entries.push([k, v]); }
};
globalThis.EvaluateClient = require('../../src/web/static/js/evaluate_client.js');

// Minimal IndexedDB + IDBKeyRange for local_cache.js singleton
const idbMap = new Map();
globalThis.IDBKeyRange = {
  bound: (lo, hi) => ({ lo, hi })
};
globalThis.indexedDB = {
  open() {
    const req = { result: {
      createObjectStore() {},
      transaction() {
        const tx = {};
        const os = {
          get(key) { const r = {}; queueMicrotask(() => { r.onsuccess?.({ target: { result: idbMap.get(key) } }); }); return r; },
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
    } };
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
    offsetWidth: 100,
    offsetHeight: 64,
    offsetTop: 0,
    offsetLeft: 0,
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
      return child;
    },
    append(...nodes) {
      nodes.forEach(n => { if (n && typeof n === 'object') this.appendChild(n); });
    },
    prepend(...nodes) {
      nodes.forEach(n => { if (n && typeof n === 'object') { n.parentElement = this; children.unshift(n); this.firstElementChild = children[0] || null; } });
    },
    replaceChildren(...nodes) {
      children.length = 0;
      this.firstElementChild = null;
      this.append(...nodes);
    },
    remove() {},
    scrollIntoView() {},
    before() {},
    after() {},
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
    closest(selector) {
      const parts = selector.split(',').map(s => s.trim());
      for (let cur = this; cur; cur = cur.parentElement) {
        for (const p of parts) {
          if (p === '[hidden]' && (cur.hidden || cur.hasAttribute?.('hidden'))) return cur;
          if (p === '[inert]' && (cur.inert || cur.hasAttribute?.('inert'))) return cur;
          if (p.startsWith('.') && cur.classList?.contains(p.slice(1))) return cur;
          if (p.startsWith('#') && cur.id === p.slice(1)) return cur;
        }
      }
      return null;
    },
    querySelector(sel) {
      if (sel === 'span') return children.find(c => c.tagName === 'SPAN') || makeEl('', 'SPAN');
      return getEl(sel);
    },
    querySelectorAll() { return []; }
  };
  Object.defineProperty(el, 'className', {
    get() { return ''; },
    set(v) { el.classList = makeClassList(String(v).split(/\s+/).filter(Boolean)); }
  });
  return el;
}

const skipLink = makeEl('skipLink', 'A');
skipLink.setAttribute('href', '#landingMain');

function getEl(sel) {
  if (!sel) return null;
  if (sel === 'a.skip') return skipLink;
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
  addEventListener() {},
  dispatchEvent() { return true; }
};
globalThis.window = globalThis;

const { usable } = await import('../../src/web/static/js/ui.js');
const { showView } = await import('../../src/web/static/js/nav.js');
const { localCache } = await import('../../src/web/static/js/local_cache.js');
const { RENDER, S } = await import('../../src/web/static/js/state.js');
const { init, syncProfileAfterAvatar } = await import('../../src/web/static/js/main.js');

/* ---------- 1. UI-DEFECT-02: usable() respects [inert] and [hidden] ---------- */
test('UI-DEFECT-02: usable() excludes elements inside [inert] and [hidden] containers', () => {
  const modal = makeEl('settingsModal', 'DIV');
  const listPane = makeEl('settingsList', 'SECTION');
  const detailPane = makeEl('settingsDetail', 'DIV');
  modal.appendChild(listPane);
  modal.appendChild(detailPane);

  const listBtn = makeEl('permBtn', 'BUTTON');
  listPane.appendChild(listBtn);
  const backBtn = makeEl('backBtn', 'BUTTON');
  detailPane.appendChild(backBtn);

  // Initial list state: listPane active, detailPane inert
  listPane.inert = false;
  detailPane.inert = true;
  assert.equal(usable(listBtn), true);
  assert.equal(usable(backBtn), false);

  // Sub-pane open: settingsList becomes inert, settingsDetail becomes active
  listPane.inert = true;
  detailPane.inert = false;
  assert.equal(usable(listBtn), false, 'controls inside [inert] #settingsList must be ignored by focus trap');
  assert.equal(usable(backBtn), true, 'controls inside active #settingsDetail remain usable');

  // Attribute-based inert, hidden ancestor, disabled, and tabindex="-1"
  const attrInertParent = makeEl('inertWrap', 'DIV');
  attrInertParent.setAttribute('inert', '');
  const childInAttrInert = makeEl('c1', 'BUTTON');
  attrInertParent.appendChild(childInAttrInert);
  assert.equal(usable(childInAttrInert), false);

  const hiddenParent = makeEl('hiddenWrap', 'DIV');
  hiddenParent.hidden = true;
  const childInHidden = makeEl('c2', 'BUTTON');
  hiddenParent.appendChild(childInHidden);
  assert.equal(usable(childInHidden), false);

  const disabledBtn = makeEl('c3', 'BUTTON');
  disabledBtn.disabled = true;
  assert.equal(usable(disabledBtn), false);

  const negTabBtn = makeEl('c4', 'BUTTON');
  negTabBtn.setAttribute('tabindex', '-1');
  assert.equal(usable(negTabBtn), false);
});

/* ---------- 2. UI-DEFECT-12: layout.css header.top z-index stacking ---------- */
test('UI-DEFECT-12: header.top z-index is 70 (above .ev-dock 60 and below .mbg 100)', () => {
  const layoutCss = fs.readFileSync(path.join(ROOT, 'src/web/static/css/layout.css'), 'utf8');
  const screensCss = fs.readFileSync(path.join(ROOT, 'src/web/static/css/screens.css'), 'utf8');

  const headerMatch = layoutCss.match(/header\.top\s*\{[^}]*z-index:\s*(\d+)/);
  const dockMatch = screensCss.match(/\.ev-dock\s*\{[^}]*z-index:\s*(\d+)/);
  const modalMatch = screensCss.match(/\.mbg\s*\{[^}]*z-index:\s*(\d+)/);

  assert.ok(headerMatch, 'header.top rule with z-index exists in layout.css');
  assert.ok(dockMatch, '.ev-dock rule with z-index exists in screens.css');
  assert.ok(modalMatch, '.mbg rule with z-index exists in screens.css');

  const headerZ = Number(headerMatch[1]);
  const dockZ = Number(dockMatch[1]);
  const modalZ = Number(modalMatch[1]);

  assert.equal(headerZ, 70);
  assert.ok(headerZ > dockZ, `header.top (${headerZ}) must stack above .ev-dock (${dockZ})`);
  assert.ok(headerZ < modalZ, `header.top (${headerZ}) must remain below .mbg (${modalZ})`);
});

/* ---------- 3. UI-DEFECT-04: #schModalError presence & CSS class contract ---------- */
test('UI-DEFECT-04: #schModalError sits right above .sch-form-actions inside #schForm with .ferr/.show visibility', () => {
  const html = fs.readFileSync(path.join(ROOT, 'src/web/templates/index.html'), 'utf8');
  const componentsCss = fs.readFileSync(path.join(ROOT, 'src/web/static/css/components.css'), 'utf8');

  const modalIdx = html.indexOf('id="schEventModal"');
  const formIdx = html.indexOf('id="schForm"', modalIdx);
  const errMatch = html.slice(formIdx).match(/<p\s+[^>]*id="schModalError"[^>]*><\/p>/);
  assert.ok(errMatch, '#schModalError <p> element exists inside #schForm');

  const tag = errMatch[0];
  assert.match(tag, /role="alert"/);
  assert.match(tag, /class="[^"]*\bferr\b[^"]*"/, '#schModalError includes .ferr class matching #schStartError');

  // Must appear immediately before .sch-form-actions
  assert.match(
    html.slice(formIdx),
    /id="schModalError"[^>]*><\/p><div class="actions sch-form-actions">/
  );

  // Verify components.css hides .ferr by default and displays .ferr.show
  assert.match(componentsCss, /\.ferr\s*\{[^}]*display:\s*none/);
  assert.match(componentsCss, /\.ferr\.show\s*\{[^}]*display:\s*block/);
});

/* ---------- 4. UI-DEFECT-07: All 10 password inputs in index.html have maxlength="72" ---------- */
test('UI-DEFECT-07: every <input type="password"> in index.html enforces maxlength="72"', () => {
  const html = fs.readFileSync(path.join(ROOT, 'src/web/templates/index.html'), 'utf8');
  const pwTags = [...html.matchAll(/<input\b[^>]*\btype="password"[^>]*>/g)].map(m => m[0]);

  assert.equal(pwTags.length, 10, 'expected all 10 password inputs in index.html');
  const expectedIds = [
    'authPassword', 'authPassword2', 'resetNew', 'resetNew2',
    'mpCurrent', 'mpNew', 'mpNew2', 'mpCodeNew', 'mpCodeNew2', 'delPassword'
  ];
  const foundIds = pwTags.map(tag => (tag.match(/\bid="([^"]+)"/) || [])[1]);
  assert.deepEqual(foundIds, expectedIds);

  for (const tag of pwTags) {
    assert.match(tag, /\bmaxlength="72"/, `missing maxlength="72" on ${tag}`);
  }
});

/* ---------- 5. UI-DEFECT-23b: Skip-link target on Landing and App view transitions ---------- */
test('UI-DEFECT-23b: skip link targets #landingMain on Landing and switches to #main on App', () => {
  const html = fs.readFileSync(path.join(ROOT, 'src/web/templates/index.html'), 'utf8');

  assert.match(html, /<a class="skip" href="#landingMain"/);
  assert.match(html, /<div id="viewLanding">\s*<div id="landingMain" tabindex="-1">\s*<section class="l-stage" id="lStage">/);
  assert.match(html, /<main id="main" tabindex="-1">/);

  showView('app');
  assert.equal(getEl('#viewApp').hidden, false);
  assert.equal(getEl('#viewLanding').hidden, true);
  assert.equal(skipLink.getAttribute('href'), '#main');

  showView('landing');
  assert.equal(getEl('#viewLanding').hidden, false);
  assert.equal(getEl('#viewApp').hidden, true);
  assert.equal(skipLink.getAttribute('href'), '#landingMain');
});

/* ---------- 6. UI-DEFECT-05 & 23a: Avatar upload/remove version + cache sync & user guard ---------- */
test('UI-DEFECT-05: syncProfileAfterAvatar fetches /api/profile when response has no version and updates S.profile.version + IndexedDB', async () => {
  idbMap.clear();
  const user = { id: 'u-1', email: 'ana@example.com', name: 'Ana' };
  S.user = user;
  S.auth = { access_token: 'tok-1', expires_in: 3600, user_id: 'u-1' };
  S.profile = { displayName: 'Ana', gender: null, age: 25, accent: 'General American', emailReminders: true, version: 1 };
  S.avatar = null;
  S.screen = 'profile';
  let profileRendered = 0;
  RENDER.profile = () => { profileRendered++; };

  await localCache.savePart('u-1', 'profile', {
    id: 'u-1', email: 'ana@example.com', display_name: 'Ana', gender: null, age: 25,
    target_accent: 'General American', consent_recording: true, avatar_url: null, version: 1
  });

  const calls = [];
  globalThis.fetch = async url => {
    calls.push(url);
    return {
      ok: true,
      status: 200,
      clone() { return this; },
      json: async () => ({
        id: 'u-1', email: 'ana@example.com', display_name: 'Ana', gender: null, age: 25,
        target_accent: 'General American', consent_recording: true, avatar_url: 'https://cdn.example/av1.png', version: 2
      })
    };
  };

  await syncProfileAfterAvatar(user, { avatar_url: 'https://cdn.example/av1.png' });

  assert.deepEqual(calls, ['/api/profile']);
  assert.strictEqual(S.user, user, 'S.user object identity is preserved');
  assert.equal(S.profile.version, 2);
  assert.equal(S.avatar, 'https://cdn.example/av1.png');
  assert.ok(profileRendered >= 1);

  const cached = await localCache.readAll('u-1');
  assert.equal(cached.profile.version, 2);
  assert.equal(cached.profile.avatar_url, 'https://cdn.example/av1.png');
});

test('UI-DEFECT-05: syncProfileAfterAvatar uses j.version directly when backend returns integer version', async () => {
  idbMap.clear();
  const user = { id: 'u-2', email: 'ben@example.com', name: 'Ben' };
  S.user = user;
  S.profile = { displayName: 'Ben', gender: null, age: null, accent: 'British', emailReminders: true, version: 3 };
  await localCache.savePart('u-2', 'profile', {
    id: 'u-2', email: 'ben@example.com', display_name: 'Ben', target_accent: 'British', avatar_url: 'https://cdn.example/old.png', version: 3
  });

  let fetchCalled = false;
  globalThis.fetch = async () => { fetchCalled = true; throw new Error('should not fetch /api/profile'); };

  await syncProfileAfterAvatar(user, { avatar_url: null, version: 4 });

  assert.equal(fetchCalled, false);
  assert.equal(S.profile.version, 4);
  const cached = await localCache.readAll('u-2');
  assert.equal(cached.profile.version, 4);
  assert.equal(cached.profile.avatar_url, null);
});

test('UI-DEFECT-05 & 23a: #avFile.onchange and #avRemove.onclick sync version & guard against user switch / logout', async () => {
  idbMap.clear();
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => null });
  init();

  const user1 = { id: 'u-10', email: 'u10@example.com', name: 'Ten' };
  const user2 = { id: 'u-20', email: 'u20@example.com', name: 'Twenty' };

  // Part A: #avFile.onchange completes PUT + /api/profile sync before settling
  S.user = user1;
  S.auth = { access_token: 'tok-10', expires_in: 3600, user_id: 'u-10' };
  S.profile = { displayName: 'Ten', version: 1 };
  S.avatar = null;
  RENDER.profile = () => {};

  let resolveProfileGet;
  globalThis.fetch = (url, opts) => {
    if (url === '/api/profile/avatar' && opts?.method === 'PUT') {
      return Promise.resolve({ ok: true, status: 200, clone() { return this; }, json: async () => ({ avatar_url: 'https://cdn.example/u10.png' }) });
    }
    if (url === '/api/profile') {
      return new Promise(resolve => {
        resolveProfileGet = () => resolve({
          ok: true, status: 200, clone() { return this; },
          json: async () => ({ id: 'u-10', email: 'u10@example.com', display_name: 'Ten', target_accent: 'American', consent_recording: true, avatar_url: 'https://cdn.example/u10.png', version: 7 })
        });
      });
    }
    return Promise.resolve({ ok: false, status: 500, json: async () => null });
  };

  getEl('#avFile').onchange({ target: { files: [{ name: 'pic.png' }], value: 'C:\\fakepath\\pic.png' } });
  await new Promise(r => setTimeout(r, 15));
  assert.ok(resolveProfileGet, 'follow-up GET /api/profile started');
  resolveProfileGet();
  await new Promise(r => setTimeout(r, 15));

  assert.equal(S.profile.version, 7);
  assert.equal((await localCache.readAll('u-10')).profile.version, 7);

  // Part B: User switches mid-flight during #avRemove -> callback must NOT touch user2 state
  let resolveDelete;
  globalThis.fetch = (url, opts) => {
    if (url === '/api/profile/avatar' && opts?.method === 'DELETE') {
      return new Promise(resolve => {
        resolveDelete = () => resolve({ ok: true, status: 200, clone() { return this; }, json: async () => ({ avatar_url: null, version: 8 }) });
      });
    }
    return Promise.resolve({ ok: false, status: 500, json: async () => null });
  };

  getEl('#avRemove').onclick();
  assert.equal(typeof S.confirmCb, 'function', 'confirm dialog callback registered');
  const runConfirm = S.confirmCb;
  S.confirmCb = null;
  runConfirm();

  await new Promise(r => setTimeout(r, 10));
  // Simulate logout + login as user2 while DELETE is in flight
  S.user = user2;
  S.profile = { displayName: 'Twenty', version: 1 };
  S.avatar = 'https://cdn.example/u20-keep.png';

  resolveDelete();
  await new Promise(r => setTimeout(r, 15));

  assert.equal(S.avatar, 'https://cdn.example/u20-keep.png', 'user2 avatar must not be cleared by stale user1 callback');
  assert.equal(S.profile.version, 1, 'user2 profile version must not be mutated by stale user1 callback');
});

import { api } from '../api.js';
import { applyProfile, userName } from './auth_panel.js';
import { renderAccount } from '../nav.js';
import { T, valueText } from '../i18n.js';
import { fillTopicSelect } from '../screens/script_studio.js';
import { RENDER, S } from '../state.js';
import { chooseVersion, syncWrite } from '../sync.js';
import { closeModal, openModal, toast } from '../ui.js';
import { $, esc } from '../utils.js';

/* ---------- profile modal ---------- */
export function openProfileModal(first) {
  S.pmFirst = first;
  const p = S.profile || {};
  $('#mpTitle').textContent = T(first ? 'pm.titleFirst' : 'pm.titleEdit');
  $('#mpSub').textContent = T(first ? 'pm.subFirst' : 'pm.subEdit');
  $('#mpCancel').hidden = first;
  $('#mpDisplayName').value = p.displayName || '';
  $('#mpGender').innerHTML = '<option value="">' + esc(T('pm.genderPh')) + '</option>' + T('pm.genders').map(g => '<option value="' + esc(g) + '">' + esc(valueText(g)) + '</option>').join('');
  $('#mpGender').value = p.gender || '';
  $('#mpAge').value = p.age != null ? p.age : '';
  $('#mpAccents').innerHTML = T('pm.accents').map(a => '<label><input type="radio" name="pmAccent" value="' + esc(a) + '"' + (p.accent === a ? ' checked' : '') + '> ' + esc(valueText(a)) + '</label>').join('');
  ['eAge', 'eAccent'].forEach(i => $('#' + i).classList.remove('show'));
  $('#mpAge').removeAttribute('aria-invalid');
  openModal('profileModal', { lock: first, focus: first ? '#mpGender' : undefined });
}
export function saveProfileModal() {
  const age = $('#mpAge').value.trim(), acc = $('input[name=pmAccent]:checked');
  const n = age === '' ? null : Number(age);
  const okAge = n === null || (Number.isInteger(n) && n >= 1 && n <= 120);
  $('#eAge').classList.toggle('show', !okAge); $('#mpAge').setAttribute('aria-invalid', String(!okAge));
  $('#eAccent').classList.toggle('show', !acc);
  if (!okAge) { $('#mpAge').focus(); return; }
  if (!acc) { $('input[name=pmAccent]').focus(); return; }
  const next = { displayName: $('#mpDisplayName').value.trim() || null, gender: $('#mpGender').value || null, age: n, accent: acc.value };
  // Shown at once; the outbox sends it in the background and it is undone if the server refuses.
  const before = { profile: S.profile, name: S.user.name };
  showProfile({ ...S.profile, ...next });
  closeModal('profileModal'); toast(T('pm.saved'));
  sendProfile({ display_name: next.displayName, gender: next.gender, age: next.age, target_accent: next.accent }, before.profile && before.profile.version)
    .then(result => {
      if (result.ok || result.cancelled || result.conflict) return;
      if (!S.user) return;
      S.profile = before.profile; S.user.name = before.name;   // undo
      showProfile(S.profile);
      if (result.status !== 401) toast(T('pm.saveErr'), true);
    });
}
function showProfile(profile) {
  S.profile = profile;
  S.user.name = userName(profile.displayName, S.user.email); renderAccount();
  fillTopicSelect();
  if (RENDER[S.screen]) RENDER[S.screen]();
}
/* PATCH /api/profile with If-Match; on 409 version_conflict asks which copy to keep. */
function sendProfile(body, version) {
  return syncWrite({ method: 'PATCH', url: '/api/profile', body, ifMatch: version }).then(result => {
    if (result.ok && result.json && S.user) S.profile.version = result.json.version;
    if (!result.conflict || !result.latest) return result;
    return chooseVersion(T('sync.whatProfile')).then(choice => {
      if (choice === 'mine') return sendProfile(body, result.latest.version);
      if (S.user) { applyProfile(result.latest); showProfile(S.profile); toast(T('sync.theirsKept')); }
      return result;
    });
  });
}
/* Keep profiles.consent_recording in step with the Consent Modal and Permissions.
   Resolves true once the server has saved it; false (no toast) when it could not. */
export function saveConsent(on) {
  if (!S.user) return Promise.resolve(false);
  return api('/api/profile', { method: 'PATCH', json: { consent_recording: on } }).then(r => r.ok, () => false);
}

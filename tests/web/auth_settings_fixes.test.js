'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../src/web/static/js');
const readJs = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { MAX_PASSWORD_LENGTH: SIGNUP_MAX, isPasswordTooLongError } = require('../../src/web/static/js/signup_form.js');
const { MAX_PASSWORD_LENGTH: RESET_MAX, resetFormError } = require('../../src/web/static/js/reset_form.js');
const { normalizeOtp } = require('../../src/web/static/js/otp_utils.js');

const i18nSource = readJs('i18n.js').replace(/^import .*$/m, '');
const i18nMod = import('data:text/javascript;base64,' + Buffer.from(i18nSource).toString('base64'));

/* ---- UI-DEFECT-07: 72-char password ceiling & classic UMD module safety ---- */
test('UI-DEFECT-07: i18n TEXT.auth.errTooLong exists and interpolates {max}', async () => {
  const { TEXT, T } = await i18nMod;
  assert.equal(TEXT.auth.errTooLong, 'Use a password with at most {max} characters.');
  assert.equal(T('auth.errTooLong', { max: 72 }), 'Use a password with at most 72 characters.');
});

test('UI-DEFECT-07: signup_form.js and reset_form.js stay classic UMD scripts without ES import/export', () => {
  for (const rel of ['signup_form.js', 'reset_form.js']) {
    const src = readJs(rel);
    assert.equal(/^\s*(import|export)\b/m.test(src), false, `${rel} must not use ES module import/export syntax`);
  }
  assert.equal(SIGNUP_MAX, 72);
  assert.equal(RESET_MAX, 72);
});

test('UI-DEFECT-07: resetFormError enforces 72-char ceiling and custom maxPassword', () => {
  const pw72 = 'p'.repeat(72), pw73 = 'p'.repeat(73);
  assert.equal(resetFormError({ code: '123456', password: pw72, password2: pw72 }, 6, 8), null);
  assert.equal(resetFormError({ code: '123456', password: pw73, password2: pw73 }, 6, 8), 'auth.errTooLong');
  assert.equal(resetFormError({ code: '123456', password: 'p'.repeat(20), password2: 'p'.repeat(20) }, 6, 8, 16), 'auth.errTooLong');
  assert.equal(resetFormError({ code: '123456', password: 'p'.repeat(16), password2: 'p'.repeat(16) }, 6, 8, 16), null);
});

test('UI-DEFECT-07: auth_panel, reset_panel, and settings_modal guard >72 and map server errors via isPasswordTooLongError', () => {
  const authSrc = readJs('modals/auth_panel.js');
  const resetSrc = readJs('modals/reset_panel.js');
  const settingsSrc = readJs('modals/settings_modal.js');

  for (const [name, src] of [['auth_panel.js', authSrc], ['reset_panel.js', resetSrc], ['settings_modal.js', settingsSrc]]) {
    assert.match(src, /CONFIG\.AUTH\s*&&\s*CONFIG\.AUTH\.maxPasswordLength/, `${name} should read CONFIG.AUTH.maxPasswordLength`);
    assert.match(src, /isPasswordTooLongError\(status,\s*j\)/, `${name} should check isPasswordTooLongError(status, j)`);
    assert.match(src, /auth\.errTooLong/, `${name} should render auth.errTooLong`);
  }
  assert.match(authSrc, /export function applyProfile\(p\)/, 'applyProfile export must be preserved for main.js');
  assert.match(resetSrc, /'auth\.errTooLong':\s*'#resetNew'/);
  assert.match(resetSrc, /T\(problem,\s*\{\s*n:\s*otpLength\(\),\s*max\s*\}\)/);
  assert.match(settingsSrc, /T\(problem,\s*\{\s*n:\s*otpLength\(\),\s*max\s*\}\)/);
  assert.equal(isPasswordTooLongError(422, { detail: [{ type: 'string_too_long', loc: ['body', 'password'] }] }), true);
});

/* ---- UI-DEFECT-09: testMic timer starts only in onOpen and is cleared in stopAudioTest ---- */
test('UI-DEFECT-09: settings_modal starts 1800ms mic test timer inside onOpen and clears it on stopAudioTest', () => {
  const src = readJs('modals/settings_modal.js');
  const testMicBlock = src.slice(src.indexOf('export function testMic()'), src.indexOf('function saveAudio()'));
  const stopBlock = src.slice(src.indexOf('export function stopAudioTest()'), src.indexOf('/* ---- Change password'));

  assert.match(src, /let audioTestTimer\s*=\s*0;/);
  assert.match(testMicBlock, /onOpen:\s*\(\)\s*=>\s*\{[\s\S]*clearTimeout\(audioTestTimer\);[\s\S]*audioTestTimer\s*=\s*setTimeout\([\s\S]*1800\)/);
  // Ensure no setTimeout sits outside onOpen after levelAnim(...)
  const afterLevelAnim = testMicBlock.slice(testMicBlock.lastIndexOf('});') + 3);
  assert.equal(/setTimeout/.test(afterLevelAnim), false, 'testMic must not start setTimeout before getUserMedia resolves');
  assert.match(stopBlock, /clearTimeout\(audioTestTimer\);\s*audioTestTimer\s*=\s*0;/);
});

/* ---- UI-DEFECT-10: sendCode network catch routes to #mpCodeErr and re-enables #mpCodeResend ---- */
test('UI-DEFECT-10: sendCode catch shows error on visible pane and re-enables #mpCodeResend when in code form', () => {
  const src = readJs('modals/settings_modal.js');
  const sendCodeBlock = src.slice(src.indexOf('async function sendCode()'), src.indexOf('async function saveWithCode()'));
  assert.match(sendCodeBlock, /catch\s*\(_\)\s*\{[\s\S]*const inCode\s*=\s*!\$\('#mpWithCode'\)\.hidden;[\s\S]*showErr\(\$\(inCode \? '#mpCodeErr' : '#mpErr'\),\s*T\('auth\.errServer'\)\);[\s\S]*if \(inCode\) \$\('#mpCodeResend'\)\.disabled\s*=\s*false;/);
});

/* ---- UI-DEFECT-18: auto resendOtp(true) suppresses 429 error banner while manual click still shows it ---- */
test('UI-DEFECT-18: resendOtp(auto = false) suppresses #otpError on auto 429 but shows it on manual click', () => {
  const src = readJs('modals/auth_panel.js');
  const openBlock = src.slice(src.indexOf('function openOtpStep('), src.indexOf('function closeOtpStep('));
  const resendBlock = src.slice(src.indexOf('async function resendOtp('), src.indexOf('async function submitOtp('));
  const initBlock = src.slice(src.indexOf('function initOtp()'));

  assert.match(openBlock, /if \(resend\) resendOtp\(true\);/);
  assert.match(resendBlock, /async function resendOtp\(auto = false\)/);
  assert.match(resendBlock, /else if \(status === 429\)\s*\{\s*if \(auto !== true\) showErr\(\$\('#otpError'\),\s*T\('auth\.errRateLimited'\)\);\s*current\.sentAt = Date\.now\(\);\s*startOtpCountdown\(\);/);
  assert.match(initBlock, /\$\('#otpResend'\)\.addEventListener\('click',\s*\(\) => resendOtp\(false\)\);/);
});

/* ---- UI-DEFECT-21: #resetCode & #mpCode normalize pasted OTP and clear error ---- */
test('UI-DEFECT-21: #resetCode and #mpCode normalize pasted OTPs and clear error banners', () => {
  const resetSrc = readJs('modals/reset_panel.js');
  const settingsSrc = readJs('modals/settings_modal.js');

  assert.match(resetSrc, /code\.addEventListener\('paste',[\s\S]*e\.preventDefault\(\);[\s\S]*OtpUtils\.normalizeOtp\([\s\S]*clearErr\(\$\('#resetError'\)\)/);
  assert.match(settingsSrc, /mpCode\.addEventListener\('input',[\s\S]*OtpUtils\.normalizeOtp\([\s\S]*clearErr\(\$\('#mpCodeErr'\)\)/);
  assert.match(settingsSrc, /mpCode\.addEventListener\('paste',[\s\S]*e\.preventDefault\(\);[\s\S]*OtpUtils\.normalizeOtp\([\s\S]*clearErr\(\$\('#mpCodeErr'\)\)/);

  // Verify exact paste splice + normalize behavior on "123 456"
  const paste = (cur, start, end, clip, len) => normalizeOtp(cur.slice(0, start) + clip + cur.slice(end), len);
  assert.equal(paste('', 0, 0, '123 456', 6), '123456');
  assert.equal(paste('99', 0, 2, '12-34 56', 6), '123456');
});

/* ---- UI-DEFECT-23c: startup awaits capped(resumeWrites(), 3000) before server refreshes ---- */
test('UI-DEFECT-23c: startFromServer and startFromCache wait on capped(resumeWrites(), 3000) before GET refreshes', () => {
  const authSrc = readJs('modals/auth_panel.js');
  const syncSrc = readJs('sync.js');

  // sync.js resumeWrites() must return a Promise (outbox.resume)
  assert.match(syncSrc, /export function resumeWrites\(\)\s*\{\s*return S\.user \? outbox\.resume\(S\.user\.id\) : Promise\.resolve\(0\);\s*\}/);

  const serverBlock = authSrc.slice(authSrc.indexOf('function startFromServer('), authSrc.indexOf('/* Page load with a cache:'));
  const cacheBlock = authSrc.slice(authSrc.indexOf('function startFromCache('), authSrc.indexOf('/* Background GET /api/profile'));

  assert.match(serverBlock, /capped\(resumeWrites\(\),\s*3000\)\.then\(\(\) => \{[\s\S]*if \(S\.user !== user\)[\s\S]*loadSavedScripts\(\);[\s\S]*loadHistory\(\)/);
  assert.match(cacheBlock, /capped\(resumeWrites\(\),\s*3000\)\.then\(\(\) => \{[\s\S]*if \(S\.user !== user\) return;[\s\S]*loadSavedScripts\(\);\s*loadHistory\(\);\s*refreshProfile\(user\);[\s\S]*\}\);/);
  // startFromCache still paints immediately from cache via fontsReady() without blocking on resumeWrites
  assert.match(cacheBlock, /return fontsReady\(\)\.then\(\(\) => \{[\s\S]*showApp\(false,\s*user,\s*baselineDone\);/);
});

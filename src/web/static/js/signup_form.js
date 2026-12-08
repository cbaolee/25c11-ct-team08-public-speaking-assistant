/* Sign up form rules, kept apart from the DOM so tests/web can check them.
   isSignupReady() decides when the Create account button turns on; the server checks again. */
(function (root) {
  'use strict';
  const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  const MAX_PASSWORD_LENGTH = 72;
  function isValidAge(ageText) {
    const text = String(ageText ?? '').trim();
    if (text === '') return true;   // age is optional
    const age = Number(text);
    return Number.isInteger(age) && age >= 1 && age <= 120;
  }
  function isSignupReady(form, minPassword, maxPassword) {
    const f = form || {};
    const pw = String(f.password ?? '');
    const max = maxPassword == null ? MAX_PASSWORD_LENGTH : maxPassword;
    return EMAIL_RE.test(String(f.email ?? '').trim())
      && pw.length >= minPassword
      && pw.length <= max
      && f.password2 === f.password
      && String(f.displayName ?? '').trim() !== ''
      && isValidAge(f.age)
      && !!f.accent
      && f.consent === true;
  }
  function isPasswordTooLongError(status, j) {
    if (j && j.error_code === 'password_too_long') return true;
    return status === 422 && Array.isArray(j && j.detail) && j.detail.some(function (d) {
      return d && d.type === 'string_too_long' && Array.isArray(d.loc) && d.loc.some(function (k) { return /password/i.test(String(k)); });
    });
  }
  function evaluateSignupPassword(password, password2, minPassword, maxPassword, touched) {
    const pw = String(password ?? '');
    const pw2 = String(password2 ?? '');
    const max = maxPassword == null ? MAX_PASSWORD_LENGTH : maxPassword;
    const t = touched || {};
    const lenOk = pw.length >= minPassword && pw.length <= max;
    const lenState = lenOk ? 'ok' : (t.pw || pw.length > 0 ? 'err' : 'idle');
    const matchOk = pw.length > 0 && pw2.length > 0 && pw === pw2;
    const matchErr = (pw2.length > 0 && pw2 !== pw) || (!!t.pw2 && pw2 !== pw);
    const matchState = matchOk ? 'ok' : (matchErr ? 'err' : 'idle');
    const boxState = (lenState === 'err' || matchState === 'err') ? 'err' : (lenState === 'ok' && matchState === 'ok' ? 'ok' : 'idle');
    return { lenState, matchState, boxState };
  }
  const api = { MAX_PASSWORD_LENGTH, isValidAge, isSignupReady, isPasswordTooLongError, evaluateSignupPassword };
  root.SignupForm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

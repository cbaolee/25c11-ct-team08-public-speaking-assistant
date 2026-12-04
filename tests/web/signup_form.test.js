'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { MAX_PASSWORD_LENGTH, isValidAge, isSignupReady, isPasswordTooLongError } = require('../../src/web/static/js/signup_form.js');

const READY = { email: 'ana@example.com', password: 'password-1', password2: 'password-1', displayName: 'Ana', age: '21', accent: 'American', consent: true };

test('isValidAge allows an empty age and whole numbers from 1 to 120', () => {
  assert.equal(isValidAge(''), true); assert.equal(isValidAge(null), true); assert.equal(isValidAge(' 30 '), true);
  assert.equal(isValidAge('0'), false); assert.equal(isValidAge('121'), false); assert.equal(isValidAge('2.5'), false); assert.equal(isValidAge('abc'), false);
});
test('isSignupReady is true only when every field is valid and consent is ticked', () => {
  assert.equal(isSignupReady(READY, 8), true);
  assert.equal(isSignupReady({ ...READY, age: '' }, 8), true);
  assert.equal(isSignupReady({ ...READY, consent: false }, 8), false);
  assert.equal(isSignupReady({ ...READY, email: 'ana@example' }, 8), false);
  assert.equal(isSignupReady({ ...READY, password: 'short', password2: 'short' }, 8), false);
  assert.equal(isSignupReady({ ...READY, password2: 'password-2' }, 8), false);
  assert.equal(isSignupReady({ ...READY, displayName: '  ' }, 8), false);
  assert.equal(isSignupReady({ ...READY, age: '200' }, 8), false);
  assert.equal(isSignupReady({ ...READY, accent: null }, 8), false);
  assert.equal(isSignupReady(null, 8), false);
});
test('isSignupReady enforces MAX_PASSWORD_LENGTH (72) and optional maxPassword override', () => {
  assert.equal(MAX_PASSWORD_LENGTH, 72);
  const pw72 = 'a'.repeat(72), pw73 = 'a'.repeat(73);
  assert.equal(isSignupReady({ ...READY, password: pw72, password2: pw72 }, 8), true);
  assert.equal(isSignupReady({ ...READY, password: pw73, password2: pw73 }, 8), false);
  assert.equal(isSignupReady({ ...READY, password: 'a'.repeat(20), password2: 'a'.repeat(20) }, 8, 16), false);
  assert.equal(isSignupReady({ ...READY, password: 'a'.repeat(16), password2: 'a'.repeat(16) }, 8, 16), true);
});
test('isPasswordTooLongError matches password_too_long error_code and FastAPI 422 string_too_long detail', () => {
  assert.equal(isPasswordTooLongError(422, { error_code: 'password_too_long' }), true);
  assert.equal(isPasswordTooLongError(400, { error_code: 'password_too_long' }), true);
  assert.equal(isPasswordTooLongError(422, { detail: [{ type: 'string_too_long', loc: ['body', 'password'] }] }), true);
  assert.equal(isPasswordTooLongError(422, { detail: [{ type: 'string_too_long', loc: ['body', 'new_password'] }] }), true);
  assert.equal(isPasswordTooLongError(422, { detail: [{ type: 'string_too_long', loc: ['body', 'current_password'] }] }), true);
  assert.equal(isPasswordTooLongError(400, { detail: [{ type: 'string_too_long', loc: ['body', 'password'] }] }), false);
  assert.equal(isPasswordTooLongError(422, { detail: [{ type: 'string_too_long', loc: ['body', 'email'] }] }), false);
  assert.equal(isPasswordTooLongError(422, { detail: [{ type: 'string_too_short', loc: ['body', 'password'] }] }), false);
  assert.equal(isPasswordTooLongError(500, null), false);
});

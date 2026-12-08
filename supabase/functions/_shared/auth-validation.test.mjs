import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getLoginErrorMessage,
  INVALID_LOGIN_CREDENTIALS_MESSAGE,
  isValidEmailAddress,
  isValidNigerianMobileNumber,
  normalizeNigerianMobileNumber,
} from './auth-validation.ts';

test('accepts standard addresses including the valid .co top-level domain', () => {
  assert.equal(isValidEmailAddress('buyer@example.com'), true);
  assert.equal(isValidEmailAddress('buyer@gmail.co'), true);
  assert.equal(isValidEmailAddress(' buyer@example.com '), true);
});

test('rejects malformed or excessively long email addresses', () => {
  for (const email of ['', 'buyer', 'buyer@', '@example.com', 'buyer@localhost', 'buyer..name@example.com', 'buyer@-example.com', 'buyer@example..com', 'buyer name@example.com', `${'a'.repeat(65)}@example.com`]) {
    assert.equal(isValidEmailAddress(email), false, email);
  }
});

test('maps credential failures and rate limits to clear non-enumerating messages', () => {
  assert.equal(getLoginErrorMessage('invalid_credentials'), INVALID_LOGIN_CREDENTIALS_MESSAGE);
  assert.match(getLoginErrorMessage('rate_limited'), /wait/i);
  assert.equal(getLoginErrorMessage('unexpected'), null);
});

test('normalizes valid Nigerian mobile numbers and rejects unsupported formats', () => {
  assert.equal(normalizeNigerianMobileNumber('08031234567'), '+2348031234567');
  assert.equal(normalizeNigerianMobileNumber('+234 803 123 4567'), '+2348031234567');
  assert.equal(normalizeNigerianMobileNumber('8031234567'), '+2348031234567');
  assert.equal(isValidNigerianMobileNumber('07012345678'), true);
  assert.equal(isValidNigerianMobileNumber('08112345678'), true);
  assert.equal(isValidNigerianMobileNumber('09012345678'), true);
  assert.equal(isValidNigerianMobileNumber('09112345678'), true);
  assert.equal(normalizeNigerianMobileNumber('0801234567'), null);
  assert.equal(normalizeNigerianMobileNumber('02031234567'), null);
  assert.equal(isValidNigerianMobileNumber('86459294849'), false);
  assert.equal(isValidNigerianMobileNumber('+1 415 555 2671'), false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractDojahNinIdentity,
  isValidNin,
  matchesNinProfileName,
} from './nin-verification.ts';

test('accepts only an 11-digit NIN', () => {
  assert.equal(isValidNin('12345678901'), true);
  assert.equal(isValidNin('1234567890'), false);
  assert.equal(isValidNin('1234567890a'), false);
  assert.equal(isValidNin(12345678901), false);
});

test('matches account names in either order and accepts middle-name variants', () => {
  assert.equal(matchesNinProfileName('Ada O. Okafor', {
    first_name: 'ADA',
    middle_name: 'Oluwatobi',
    last_name: 'Okafor',
  }), true);
  assert.equal(matchesNinProfileName('Okafor Ada', {
    first_name: 'Ada',
    last_name: 'Okafor',
  }), true);
  assert.equal(matchesNinProfileName('Ada Oluwatobi Okafor', {
    first_name: 'Ada',
    middle_name: 'O',
    last_name: 'Okafor',
  }), true);
  assert.equal(matchesNinProfileName('Ada Oluwatobi Okafor', {
    first_name: 'Ada',
    last_name: 'Okafor',
  }), true);
});

test('extracts names from Dojah NIN lookup results', () => {
  assert.deepEqual(extractDojahNinIdentity({
    entity: {
      first_name: 'Ada',
      middle_name: 'Oluwatobi',
      last_name: 'Okafor',
    },
  }), {
    first_name: 'Ada',
    middle_name: 'Oluwatobi',
    last_name: 'Okafor',
  });
  assert.deepEqual(extractDojahNinIdentity({
    entity: {
      first_name: 'Ada',
      last_name: 'Okafor',
      other_names: 'Oluwatobi',
    },
  }), {
    first_name: 'Ada',
    last_name: 'Okafor',
    middle_name: 'Oluwatobi',
  });
  assert.equal(extractDojahNinIdentity({ entity: { first_name: 'Ada' } }), null);
});

test('rejects mismatched or incomplete identity names', () => {
  assert.equal(matchesNinProfileName('Ada Okafor', {
    first_name: 'Ada',
    last_name: 'Nwosu',
  }), false);
  assert.equal(matchesNinProfileName('Ada', {
    first_name: 'Ada',
    last_name: 'Okafor',
  }), false);
  assert.equal(matchesNinProfileName('Ada Okafor', {
    first_name: 'Ada',
  }), false);
  assert.equal(matchesNinProfileName('Ada Oluwatobi Okafor', {
    first_name: 'Ada',
    middle_name: 'Chiamaka',
    last_name: 'Okafor',
  }), false);
});

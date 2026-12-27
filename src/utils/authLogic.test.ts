import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isValidAccountUsername,
  normalizeAccountUsername,
  validateMultiFactorLoginInput,
} from './authLogic.ts';

test('normalizeAccountUsername trims, strips leading @, and lowercases', () => {
  assert.equal(normalizeAccountUsername('  @TeleDrive_User  '), 'teledrive_user');
  assert.equal(normalizeAccountUsername('@@Alice.01'), 'alice.01');
});

test('isValidAccountUsername accepts valid handles and rejects invalid ones', () => {
  assert.equal(isValidAccountUsername('@dev_user-9').valid, true);
  assert.equal(isValidAccountUsername('ab').valid, false);
  assert.equal(isValidAccountUsername('bad name!').valid, false);
});

test('validateMultiFactorLoginInput enforces only configured login fields', () => {
  const baseReqs = {
    requiresUsername: false,
    requiresCloudPassword: false,
    requiresTelegramPassword: false,
    telegramLoginAvailable: true,
  };
  assert.equal(validateMultiFactorLoginInput({ password: 'secret' }, baseReqs).valid, true);
  assert.equal(validateMultiFactorLoginInput({ password: '' }, baseReqs).valid, false);

  const strictReqs = {
    requiresUsername: true,
    requiresCloudPassword: true,
    requiresTelegramPassword: true,
    telegramLoginAvailable: true,
  };
  assert.equal(validateMultiFactorLoginInput({ password: 'secret' }, strictReqs).valid, false);
  assert.equal(
    validateMultiFactorLoginInput(
      { username: 'alice', password: 'secret', cloudPassword: 'cloud' },
      strictReqs
    ).valid,
    false
  );
  assert.equal(
    validateMultiFactorLoginInput(
      { username: 'alice', password: 'secret', cloudPassword: 'cloud', telegramPassword: 'tg' },
      strictReqs
    ).valid,
    true
  );
});

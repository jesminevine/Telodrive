import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNextChannelName,
  findMatchingChannels,
  hasExactChannelConflict,
  isValidApiCredentials,
  isValidPhoneNumber,
  normalizePhoneNumber,
  shouldPromptChannelConflict,
} from './channelNaming';

test('computeNextChannelName returns teledrive when none exists', () => {
  assert.equal(computeNextChannelName([]), 'teledrive');
  assert.equal(computeNextChannelName(['Saved Messages', 'Family Photos']), 'teledrive');
});

test('computeNextChannelName increments sequentially for existing teledrive channels', () => {
  assert.equal(computeNextChannelName(['teledrive']), 'teledrive 1');
  assert.equal(computeNextChannelName(['TeleDrive', 'teledrive 1']), 'teledrive 2');
  assert.equal(computeNextChannelName(['teledrive', 'teledrive 1', 'teledrive 2']), 'teledrive 3');
});

test('computeNextChannelName fills lowest gap when an earlier numbered channel was deleted', () => {
  assert.equal(computeNextChannelName(['teledrive', 'teledrive 2']), 'teledrive 1');
});

test('findMatchingChannels and hasExactChannelConflict detect case-insensitive matches', () => {
  const channels = [
    { id: '1', title: 'Work Archive', isPrivate: true },
    { id: '2', title: 'TeleDrive', isPrivate: true },
    { id: '3', title: 'teledrive 1', isPrivate: true },
    { id: '4', title: 'teledrive-backup', isPrivate: true },
  ];
  const matches = findMatchingChannels(channels);
  assert.deepEqual(matches.map((c) => c.id), ['2', '3']);
  assert.equal(hasExactChannelConflict(channels)?.id, '2');
  assert.equal(hasExactChannelConflict([channels[0], channels[2]]), null);
});

test('normalizePhoneNumber and isValidPhoneNumber validate E.164 format', () => {
  assert.equal(normalizePhoneNumber('+1 (555) 234-5678'), '+15552345678');
  assert.equal(normalizePhoneNumber('91 98765 43210'), '+919876543210');
  assert.equal(isValidPhoneNumber('+1 555 234 5678'), true);
  assert.equal(isValidPhoneNumber('1234'), false);
});

test('isValidApiCredentials rejects invalid API IDs and hashes', () => {
  assert.equal(isValidApiCredentials('12345678', '0123456789abcdef0123456789abcdef').valid, true);
  assert.equal(isValidApiCredentials('abc', '0123456789abcdef0123456789abcdef').valid, false);
  assert.equal(isValidApiCredentials(12345, 'too-short').valid, false);
});

test('shouldPromptChannelConflict prompts only once for an unlinked account with existing teledrive channel', () => {
  // Brand-new/unlinked account with existing teledrive channel from another app -> prompt once
  assert.equal(
    shouldPromptChannelConflict({
      existingAccountId: null,
      authenticatedAccountId: '7730301474',
      existingActiveChannelId: null,
      channelChoiceResolved: false,
      channelCheckStatus: 'conflict',
    }),
    true
  );

  // Returning owner who already has an active teledrive channel -> NEVER re-prompt
  assert.equal(
    shouldPromptChannelConflict({
      existingAccountId: '7730301474',
      authenticatedAccountId: '7730301474',
      existingActiveChannelId: '6094703562',
      channelChoiceResolved: false,
      channelCheckStatus: 'conflict',
    }),
    false
  );

  // Returning owner whose choice was already resolved -> NEVER re-prompt
  assert.equal(
    shouldPromptChannelConflict({
      existingAccountId: '7730301474',
      authenticatedAccountId: '7730301474',
      existingActiveChannelId: null,
      channelChoiceResolved: true,
      channelCheckStatus: 'conflict',
    }),
    false
  );

  // Auto-created or already selected -> NEVER prompt
  assert.equal(
    shouldPromptChannelConflict({
      existingAccountId: null,
      authenticatedAccountId: '7730301474',
      channelCheckStatus: 'auto_created',
    }),
    false
  );
  assert.equal(
    shouldPromptChannelConflict({
      existingAccountId: '7730301474',
      authenticatedAccountId: '7730301474',
      existingActiveChannelId: '6094703562',
      channelCheckStatus: 'selected',
    }),
    false
  );
});

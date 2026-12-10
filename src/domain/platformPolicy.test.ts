import assert from 'node:assert/strict';
import test from 'node:test';

import { hiddenKey, isHiddenAuthor, nobodyHidden, withoutHidden } from './blocking';
import { paymentsEnabled, settingsForPlatform } from './platformPolicy';
import { settingIndex } from './settings';

test('the iPhone app takes no payments; web and Android keep them', () => {
  assert.equal(paymentsEnabled('ios'), false);
  assert.equal(paymentsEnabled('android'), true);
  assert.equal(paymentsEnabled('web'), true);
});

test('payment, tip and store settings are not searchable on iOS', () => {
  const ios = settingsForPlatform(settingIndex, 'ios').map((entry) => entry.id);
  for (const id of ['payments', 'tips', 'store']) assert.ok(!ios.includes(id), id);
  assert.ok(ios.includes('delete-account'));
  assert.equal(settingsForPlatform(settingIndex, 'web').length, settingIndex.length);
});

test('blocked accounts and hidden identities are left out at once', () => {
  const posts = [
    { id: '1', network: 'open-media', author: { id: 'a', handle: '@alice' } },
    { id: '2', network: 'open-media', author: { id: 'b', handle: 'bob' } },
    { id: '3', network: 'farcaster', author: { id: 'fc:9', handle: '@Carol' } },
    { id: '4', network: 'open-media', author: { id: 'c', handle: 'carol' } },
  ];
  const network = (post: { network: string }) => post.network;
  assert.equal(withoutHidden(posts, nobodyHidden, network), posts);
  const hidden = { ids: new Set(['b']), keys: new Set([hiddenKey('farcaster', { id: 'fc:9', handle: '@CAROL' })]) };
  assert.deepEqual(withoutHidden(posts, hidden, network).map((post) => post.id), ['1', '4']);
});

test('hiding someone on one network never hides a namesake elsewhere', () => {
  const hidden = { ids: new Set<string>(), keys: new Set([hiddenKey('farcaster', { id: 'fc:1', handle: 'alice' })]) };
  assert.equal(isHiddenAuthor('farcaster', { id: 'fc:2', handle: '@Alice' }, hidden), true);
  assert.equal(isHiddenAuthor('open-media', { id: 'u1', handle: 'alice' }, hidden), false);
  assert.equal(isHiddenAuthor('lens', { id: 'l1', handle: 'alice' }, hidden), false);
  // Open Media authors are hidden by account ID, so a renamed handle stays hidden and a new owner of the handle doesn't.
  const byId = { ids: new Set<string>(), keys: new Set([hiddenKey('open-media', { id: 'u1', handle: 'alice' })]) };
  assert.equal(isHiddenAuthor('open-media', { id: 'u1', handle: 'alice2' }, byId), true);
  assert.equal(isHiddenAuthor('open-media', { id: 'u2', handle: 'alice' }, byId), false);
  // A blocked account ID only applies to Open Media content.
  assert.equal(isHiddenAuthor('farcaster', { id: 'u1', handle: 'x' }, { ids: new Set(['u1']), keys: new Set() }), false);
});

test('a new account records which terms it agreed to', async () => {
  const { termsAcceptance, termsVersion, zeroToleranceLine } = await import('./terms');
  assert.deepEqual(termsAcceptance(new Date('2026-12-09T10:00:00Z')), { terms_version: termsVersion, terms_accepted_at: '2026-12-09T10:00:00.000Z' });
  assert.match(zeroToleranceLine, /no tolerance for objectionable content or abusive users/i);
});

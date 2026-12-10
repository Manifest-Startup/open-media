import assert from 'node:assert/strict';
import test from 'node:test';

import { isHiddenAuthor, nobodyHidden, withoutHidden } from './blocking';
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

test('blocked accounts and hidden handles are left out at once', () => {
  const posts = [
    { id: '1', author: { id: 'a', handle: '@Alice' } },
    { id: '2', author: { id: 'b', handle: 'bob' } },
    { id: '3', author: { id: 'fc:9', handle: '@Carol' } },
  ];
  assert.equal(withoutHidden(posts, nobodyHidden), posts);
  const hidden = { ids: new Set(['b']), handles: new Set(['carol']) };
  assert.deepEqual(withoutHidden(posts, hidden).map((post) => post.id), ['1']);
  assert.equal(isHiddenAuthor({ id: 'x', handle: '@CAROL' }, hidden), true);
  assert.equal(isHiddenAuthor({ id: 'a', handle: 'alice' }, hidden), false);
});

test('a new account records which terms it agreed to', async () => {
  const { termsAcceptance, termsVersion, zeroToleranceLine } = await import('./terms');
  assert.deepEqual(termsAcceptance(new Date('2026-12-09T10:00:00Z')), { terms_version: termsVersion, terms_accepted_at: '2026-12-09T10:00:00.000Z' });
  assert.match(zeroToleranceLine, /no tolerance for objectionable content or abusive users/i);
});

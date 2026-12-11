import assert from 'node:assert/strict';
import test from 'node:test';

import { handOffLink, handOffSettings, isRelayActionExpired, parseInteractionTarget, parseNetworkAction, readHandOff, relayActionLifetimeMs } from './networkRelay';

const hash = `0x${'ab'.repeat(20)}`;
const hex64 = 'cd'.repeat(32);
const postId = '11111111-2222-4333-8444-555555555555';

test('a queued action names only a well-formed post on its own network', () => {
  assert.deepEqual(parseInteractionTarget({ network: 'farcaster', fid: 3, hash, extra: 'dropped' }), { network: 'farcaster', fid: 3, hash });
  assert.equal(parseInteractionTarget({ network: 'farcaster', fid: -1, hash }), undefined);
  assert.equal(parseInteractionTarget({ network: 'farcaster', fid: 3, hash: '0x12' }), undefined);
  assert.equal(parseInteractionTarget({ network: 'bluesky', uri: 'https://x', cid: 'c' }), undefined, 'Bluesky posts are at:// URIs');
  assert.equal(parseInteractionTarget({ network: 'mastodon', uri: 'http://insecure' }), undefined);
  assert.deepEqual(parseInteractionTarget({ network: 'nostr', id: hex64, pubkey: hex64 }), { network: 'nostr', id: hex64, pubkey: hex64 });
  assert.equal(parseInteractionTarget({ network: 'myspace', id: 1 }), undefined);
  assert.equal(parseInteractionTarget(null), undefined);
});

test('each action kind is read back into exactly what the app signs', () => {
  const target = { network: 'farcaster', fid: 3, hash };
  assert.deepEqual(parseNetworkAction({ kind: 'cross_post', network: 'bluesky', payload: { postId, clientId: postId, text: 'Hello' } }), { ok: true, payload: { kind: 'cross_post', postId, clientId: postId, text: 'Hello' } });
  assert.equal(parseNetworkAction({ kind: 'cross_post', network: 'bluesky', payload: { postId, text: 'Hello' } }).ok, false, 'a cross-post needs the client id its copies are keyed by');
  assert.equal(parseNetworkAction({ kind: 'cross_post', network: 'friendster', payload: { postId, clientId: postId, text: 'Hello' } }).ok, false);
  assert.deepEqual(parseNetworkAction({ kind: 'interact', network: 'farcaster', payload: { postId: 'farcaster:1', target, interaction: 'like' } }), { ok: true, payload: { kind: 'interact', postId: 'farcaster:1', target, interaction: 'like' } });
  assert.equal(parseNetworkAction({ kind: 'interact', network: 'lens', payload: { postId: 'x', target, interaction: 'like' } }).ok, false, 'the target must be on the action’s network');
  assert.equal(parseNetworkAction({ kind: 'interact', network: 'farcaster', payload: { postId: 'x', target, interaction: 'comment' } }).ok, false, 'a comment needs its text');
  assert.equal(parseNetworkAction({ kind: 'undo', network: 'farcaster', payload: { postId: 'x', target, interaction: 'comment' } }).ok, false, 'only likes and reshares are taken back');
  assert.deepEqual(parseNetworkAction({ kind: 'remove_copies', network: 'all', payload: { postId } }), { ok: true, payload: { kind: 'remove_copies', postId } });
  assert.equal(parseNetworkAction({ kind: 'remove_copies', network: 'farcaster', payload: { postId } }).ok, false);
  assert.deepEqual(parseNetworkAction({ kind: 'disconnect', network: 'x', payload: {} }), { ok: true, payload: { kind: 'disconnect' } });
});

test('pending actions expire after a week', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  assert.equal(isRelayActionExpired(new Date(now - relayActionLifetimeMs + 1000).toISOString(), now), false);
  assert.equal(isRelayActionExpired(new Date(now - relayActionLifetimeMs - 1000).toISOString(), now), true);
  assert.equal(isRelayActionExpired('not a date', now), true);
});

test('hand-off links open one real setting, on the web and in the phone app, and read back the same', () => {
  assert.ok(handOffSettings.includes('cross-posting') && handOffSettings.includes('passkeys'));
  const connect = handOffLink('https://openmedia.site/', 'cross-posting', { connect: 'farcaster' })!;
  assert.deepEqual(connect, { url: 'https://openmedia.site/settings/cross-posting?connect=farcaster', appUrl: 'openmedia://settings/cross-posting?connect=farcaster', where: 'Settings → Cross-posting' });
  assert.equal(handOffLink('https://openmedia.site', 'no-such-setting'), undefined);
  assert.deepEqual(readHandOff(connect.url), { setting: 'cross-posting', connect: 'farcaster' });
  assert.deepEqual(readHandOff(connect.appUrl), { setting: 'cross-posting', connect: 'farcaster' });
  assert.deepEqual(readHandOff('/settings/passkeys'), { setting: 'passkeys' });
  assert.deepEqual(readHandOff('/settings/security'), { setting: 'password' }, 'the older security address still works');
  assert.deepEqual(readHandOff('/settings/cross-posting?connect=myspace'), { setting: 'cross-posting' }, 'unknown networks are ignored');
  assert.equal(readHandOff('/settings/../admin'), undefined);
  assert.equal(readHandOff('openmedia://auth/callback?code=1'), undefined, 'other app links are left alone');
  assert.equal(readHandOff('/feed'), undefined);
});

import assert from 'node:assert/strict';
import test from 'node:test';

import { alreadyConnected, appLinkRedirect, cleanGatewaySearch, lastSignInMethodKey, nextGatewayStep, openPasskeyAtOnce, readLastSignInMethod, rememberSignInMethod, normalizeRecoveryCode, readGatewayParams, recoveryCodesFile, safeNext, sessionEndpoint } from './signInGateway';

const challenge = 'ab'.repeat(32);

test('the gateway reads only well-formed values from its address', () => {
  const params = readGatewayParams(`?request=${challenge}&token_hash=abcdefghijklmnopqrst&type=signup&login_hint=Ana%40Example.test&next=%2F%23feed`);
  assert.deepEqual(params, { request: challenge, tokenHash: 'abcdefghijklmnopqrst', linkType: 'signup', code: undefined, linkError: undefined, loginHint: 'ana@example.test', next: '/#feed' });
  const bad = readGatewayParams('request=nope&token_hash=<x>&type=recovery&login_hint=not-an-email&code=a');
  assert.equal(bad.request, undefined);
  assert.equal(bad.tokenHash, undefined);
  assert.equal(bad.linkType, 'magiclink', 'only sign-in link types are accepted');
  assert.equal(bad.loginHint, undefined);
  assert.equal(bad.code, undefined);
});

test('own mode only ever continues to a path on this site', () => {
  for (const value of ['//evil.test', 'https://evil.test', '/\\evil.test', 'javascript:alert(1)', '/signin', '/signin?request=x', '/ok\nx', null]) assert.equal(safeNext(value), '/', String(value));
  assert.equal(safeNext('/@ana'), '/@ana');
});

test('one-time values leave the address bar once read', () => {
  assert.equal(cleanGatewaySearch({ request: challenge, next: '/' }), `?request=${challenge}`);
  assert.equal(cleanGatewaySearch({ next: '/' }), '');
  assert.equal(cleanGatewaySearch({ next: '/#clips' }), '?next=%2F%23clips');
});

test('the steps go sign-in, second step, profile, then the app (consent) or done', () => {
  assert.equal(nextGatewayStep({ signedIn: false, secondStepNeeded: false, hasProfile: false, appMode: true }), 'sign-in');
  assert.equal(nextGatewayStep({ signedIn: true, secondStepNeeded: true, hasProfile: true, appMode: true }), 'second-step');
  assert.equal(nextGatewayStep({ signedIn: true, secondStepNeeded: false, hasProfile: false, appMode: false }), 'profile', 'every account has a profile');
  assert.equal(nextGatewayStep({ signedIn: true, secondStepNeeded: false, hasProfile: true, appMode: true }), 'consent');
  assert.equal(nextGatewayStep({ signedIn: true, secondStepNeeded: false, hasProfile: true, appMode: false }), 'done');
});

test('app mode talks only to the configured API', () => {
  assert.equal(sessionEndpoint('https://api.openmedia.site/'), 'https://api.openmedia.site/authorize/account/session');
  assert.equal(appLinkRedirect('https://api.openmedia.site', challenge), `https://api.openmedia.site/authorize/account/link?challenge=${challenge}`);
});

test('recovery codes are typed loosely and saved as a plain file', () => {
  assert.equal(normalizeRecoveryCode(' ABCD efgh-JKMN pqrs!! '), 'abcd-efgh-jkmn-pqrs');
  assert.equal(normalizeRecoveryCode('abcde'), 'abcd-e');
  const file = recoveryCodesFile(['aaaa-bbbb-cccc-dddd', 'eeee-ffff-gggg-hhhh'], 'ana@example.test', new Date('2026-11-16T00:00:00Z'));
  assert.ok(file.includes('Account: ana@example.test') && file.includes('Made: 2026-11-16') && file.includes('eeee-ffff-gggg-hhhh'));
});

test('the passkey sheet opens by itself only for people whose last sign-in here was a passkey', () => {
  assert.equal(openPasskeyAtOnce({ lastMethod: 'passkey', passkeysAvailable: true }), true);
  assert.equal(openPasskeyAtOnce({ lastMethod: 'email', passkeysAvailable: true }), false, 'email people see the page first');
  assert.equal(openPasskeyAtOnce({ lastMethod: undefined, passkeysAvailable: true }), false, 'new people never get a surprise prompt');
  assert.equal(openPasskeyAtOnce({ lastMethod: 'passkey', passkeysAvailable: false }), false);
  assert.equal(openPasskeyAtOnce({ lastMethod: 'passkey', passkeysAvailable: true, error: 'That link expired.' }), false, 'an error is shown, not covered');
});

test('the last sign-in method is a plain hint that survives broken storage', () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
  rememberSignInMethod(storage, 'passkey');
  assert.equal(values.get(lastSignInMethodKey), 'passkey');
  assert.equal(readLastSignInMethod(storage), 'passkey');
  values.set(lastSignInMethodKey, '<script>');
  assert.equal(readLastSignInMethod(storage), undefined, 'anything unexpected is ignored');
  rememberSignInMethod(storage, undefined);
  assert.equal(values.has(lastSignInMethodKey), false);
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
  assert.equal(readLastSignInMethod(broken), undefined);
  assert.doesNotThrow(() => rememberSignInMethod(broken, 'email'));
  assert.equal(readLastSignInMethod(undefined), undefined);
});

test('consent is skipped only for the exact app the account already connected', () => {
  const manifest = 'https://manifeststartup.com/oauth/open-media-client.json';
  assert.equal(alreadyConnected([{ client_id: 'other' }, { client_id: manifest }], manifest), true);
  assert.equal(alreadyConnected([{ client_id: 'https://evil.example/oauth/open-media-client.json' }], manifest), false, 'a look-alike app is a different client');
  assert.equal(alreadyConnected([], manifest), false);
  assert.equal(alreadyConnected(undefined, manifest), false);
  assert.equal(alreadyConnected([{ client_id: manifest }], undefined), false, 'no client id from the Worker means ask');
  assert.equal(alreadyConnected([{ client_id: 42 }], '42'), false);
});

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  accessToken, exchangeMailCode, formatApiCursor, mailAuthorizeURL, mailOAuthStatus, parseApiCursor, parseSecret,
  revokeMailGrant, sendMailApi, serializeSecret, syncMailApi, apiSyncLimit,
} from './mailOAuth.js';

const env = {
  CONVO_APP_ORIGIN: 'https://openmedia.site',
  GOOGLE_MAIL_CLIENT_ID: 'google-id', GOOGLE_MAIL_CLIENT_SECRET: 'google-secret',
  MICROSOFT_MAIL_CLIENT_ID: 'ms-id', MICROSOFT_MAIL_CLIENT_SECRET: 'ms-secret',
};
const state = `omc_${'a'.repeat(32)}_w`;
const challenge = 'A'.repeat(43);
const origin = 'https://openmedia.site';

const raw = (id: string, from: string, subject: string) => [
  `Message-ID: <${id}@example.test>`, `From: ${from}`, 'To: me@example.test', `Subject: ${subject}`,
  'Date: Tue, 08 Dec 2026 10:00:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', `Hello from ${subject}`, '',
].join('\r\n');

type Call = { url: string; init?: RequestInit };
function fakeFetch(routes: Array<[RegExp, (call: Call) => Response]>) {
  const calls: Call[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const route = routes.find(([pattern]) => pattern.test(url));
    if (!route) throw new Error(`unexpected request ${url}`);
    return route[1]({ url, init });
  }) as typeof fetch;
  return { fetcher, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('status says which providers are set up, without secrets', () => {
  assert.deepEqual(mailOAuthStatus(env), { gmail: true, outlook: true });
  assert.deepEqual(mailOAuthStatus({ CONVO_APP_ORIGIN: origin, GOOGLE_MAIL_CLIENT_ID: 'only-id' }), { gmail: false, outlook: false });
});

test('consent URLs ask for the least scopes, use PKCE, and come back to the server', () => {
  const gmail = new URL(mailAuthorizeURL('gmail', env, origin, { state, challenge, loginHint: 'me@gmail.com' }));
  assert.equal(gmail.host, 'accounts.google.com');
  assert.equal(gmail.searchParams.get('scope'), 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send');
  assert.equal(gmail.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(gmail.searchParams.get('access_type'), 'offline');
  assert.equal(gmail.searchParams.get('redirect_uri'), 'https://openmedia.site/v1/mail-oauth/gmail/callback');
  assert.equal(gmail.searchParams.get('login_hint'), 'me@gmail.com');
  const outlook = new URL(mailAuthorizeURL('outlook', env, origin, { state, challenge }));
  assert.equal(outlook.host, 'login.microsoftonline.com');
  assert.match(outlook.searchParams.get('scope') ?? '', /offline_access User\.Read Mail\.Read Mail\.Send/);
  assert.doesNotMatch(outlook.searchParams.get('scope') ?? '', /ReadWrite/);
});

test('consent refuses a missing challenge, a foreign state, or an unconfigured server', () => {
  assert.throws(() => mailAuthorizeURL('gmail', env, origin, { state }), /isn’t valid/);
  assert.throws(() => mailAuthorizeURL('gmail', env, origin, { state: 'evil', challenge }), /isn’t valid/);
  assert.throws(() => mailAuthorizeURL('outlook', { CONVO_APP_ORIGIN: origin }, origin, { state, challenge }), /app password/);
});

test('the code exchange keeps a refresh token and finds the address', async () => {
  const { fetcher, calls } = fakeFetch([
    [/oauth2\.googleapis\.com\/token/, () => json({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 })],
    [/gmail\/v1\/users\/me\/profile/, () => json({ emailAddress: 'Me@Gmail.com' })],
  ]);
  const result = await exchangeMailCode('gmail', env, origin, { code: 'c', verifier: 'v'.repeat(43) }, fetcher);
  assert.equal(result.email, 'me@gmail.com');
  assert.equal(result.secret.refreshToken, 'rt');
  const body = new URLSearchParams(String(calls[0].init?.body));
  assert.equal(body.get('code_verifier'), 'v'.repeat(43));
  assert.equal(body.get('client_secret'), 'google-secret');
});

test('no refresh token means no connection', async () => {
  const { fetcher } = fakeFetch([[/token/, () => json({ access_token: 'at' })]]);
  await assert.rejects(exchangeMailCode('outlook', env, origin, { code: 'c', verifier: 'v'.repeat(43) }, fetcher), /approve every permission/);
});

test('secrets round-trip, and a damaged one asks to reconnect', () => {
  const secret = { refreshToken: 'rt', accessToken: 'at', expiresAt: 5 };
  assert.deepEqual(parseSecret(serializeSecret(secret)), secret);
  assert.throws(() => parseSecret('imap-password'), /Connect this mailbox again/);
});

test('a fresh access token is reused; an old one is refreshed and Microsoft’s rotated token kept', async () => {
  const fresh = await accessToken('outlook', env, { refreshToken: 'rt', accessToken: 'at', expiresAt: Date.now() + 600_000 }, (() => { throw new Error('no fetch'); }) as unknown as typeof fetch);
  assert.equal(fresh.changed, false);
  const { fetcher } = fakeFetch([[/login\.microsoftonline\.com/, () => json({ access_token: 'new-at', refresh_token: 'new-rt', expires_in: 3600 })]]);
  const renewed = await accessToken('outlook', env, { refreshToken: 'rt', accessToken: 'old', expiresAt: Date.now() - 1 }, fetcher);
  assert.equal(renewed.changed, true);
  assert.equal(renewed.token, 'new-at');
  assert.equal(renewed.secret.refreshToken, 'new-rt');
});

test('a revoked grant asks the person to connect again', async () => {
  const { fetcher } = fakeFetch([[/token/, () => json({ error: 'invalid_grant' }, 400)]]);
  await assert.rejects(accessToken('gmail', env, { refreshToken: 'rt' }, fetcher), /Connect Gmail again/);
});

test('Gmail sync reads the inbox and sent mail as raw MIME, after the cursor', async () => {
  const { fetcher, calls } = fakeFetch([
    [/messages\?labelIds=INBOX/, () => json({ messages: [{ id: 'm1' }] })],
    [/messages\?labelIds=SENT/, () => json({ messages: [{ id: 'm2' }] })],
    [/messages\/m1\?format=raw/, () => json({ raw: Buffer.from(raw('one', '"Ada" <ada@example.test>', 'Inbox mail')).toString('base64url') })],
    [/messages\/m2\?format=raw/, () => json({ raw: Buffer.from(raw('two', 'me@example.test', 'Sent mail')).toString('base64url') })],
  ]);
  const { messages, cursor } = await syncMailApi('gmail', 'token', { cursor: 1_800_000_000, fetcher });
  assert.equal(messages.length, 2);
  assert.deepEqual(messages.map((message) => [message.sourceMessageId, message.mailbox]), [['<one@example.test>', 'INBOX'], ['<two@example.test>', 'Sent']]);
  assert.equal(messages[0].from, '"Ada" <ada@example.test>');
  assert.match(messages[0].text, /Hello from Inbox mail/);
  assert.match(decodeURIComponent(calls[0].url), /q=after:1799999999/);
  assert.equal(cursor, 1_800_000_000);
});

test('Outlook sync skips mail already stored before downloading it', async () => {
  const { fetcher, calls } = fakeFetch([
    [/mailFolders\/inbox/, () => json({ value: [{ id: 'A1', internetMessageId: '<old@example.test>' }, { id: 'A2', internetMessageId: '<new@example.test>' }] })],
    [/mailFolders\/sentitems/, () => json({ value: [] })],
    [/messages\/A2\/\$value/, () => new Response(raw('new', 'bo@example.test', 'New'))],
  ]);
  const { messages, cursor } = await syncMailApi('outlook', 'token', { fetcher, known: async () => new Set(['<old@example.test>']) });
  assert.deepEqual(messages.map((message) => message.sourceMessageId), ['<new@example.test>']);
  assert.ok(!calls.some((call) => call.url.includes('/A1/')));
  assert.equal(formatApiCursor(cursor ?? 0), `a1.${Date.parse('2026-12-08T10:00:00Z') / 1000}`);
  assert.equal(parseApiCursor('a1.123'), 123);
  assert.equal(parseApiCursor('i1.1.2..'), undefined);
});

test('Gmail sync follows every page, so a burst of mail between syncs is not lost', async () => {
  const { fetcher, calls } = fakeFetch([
    [/labelIds=INBOX.*pageToken=p2/, () => json({ messages: [{ id: 'old' }] })],
    [/labelIds=INBOX/, () => json({ messages: [{ id: 'new' }], nextPageToken: 'p2' })],
    [/labelIds=SENT/, () => json({})],
    [/messages\/old\?format=raw/, () => json({ raw: Buffer.from(raw('old', 'a@example.test', 'Old')).toString('base64url'), internalDate: '1800000100000' })],
    [/messages\/new\?format=raw/, () => json({ raw: Buffer.from(raw('new', 'a@example.test', 'New')).toString('base64url'), internalDate: '1800000200000' })],
  ]);
  const { messages, cursor } = await syncMailApi('gmail', 'token', { cursor: 1_800_000_000, fetcher });
  assert.deepEqual(messages.map((message) => message.sourceMessageId), ['<old@example.test>', '<new@example.test>']);
  assert.ok(calls.some((call) => call.url.includes('pageToken=p2')));
  assert.equal(cursor, 1_800_000_200);
});

test('when one sync cannot read everything, the cursor stops at the last message read', async () => {
  const ids = Array.from({ length: apiSyncLimit + 2 }, (_, index) => `m${index}`);
  const { fetcher } = fakeFetch([
    // Newest first, as Gmail lists.
    [/labelIds=INBOX/, () => json({ messages: [...ids].reverse().map((id) => ({ id })) })],
    [/labelIds=SENT/, () => json({})],
    [/messages\/m(\d+)\?format=raw/, (call) => {
      const n = Number(call.url.match(/messages\/m(\d+)/)?.[1]);
      return json({ raw: Buffer.from(raw(`m${n}`, 'a@example.test', `M${n}`)).toString('base64url'), internalDate: String((1_800_000_000 + n + 1) * 1000) });
    }],
  ]);
  const { messages, cursor } = await syncMailApi('gmail', 'token', { cursor: 1_800_000_000, fetcher });
  assert.equal(messages.length, apiSyncLimit);
  assert.equal(messages[0].sourceMessageId, '<m0@example.test>');
  assert.equal(cursor, 1_800_000_000 + apiSyncLimit);
});

test('a future Date header does not move the cursor: Outlook receipt time does', async () => {
  const future = 'Date: Fri, 01 Jan 2100 00:00:00 +0000';
  const { fetcher } = fakeFetch([
    [/mailFolders\/inbox/, () => json({ value: [{ id: 'F1', internetMessageId: '<f@example.test>', receivedDateTime: '2026-12-08T11:00:00Z' }] })],
    [/mailFolders\/sentitems/, () => json({ value: [] })],
    [/messages\/F1\/\$value/, () => new Response(raw('f', 'x@example.test', 'Future').replace(/Date: .*/, future))],
  ]);
  const { messages, cursor } = await syncMailApi('outlook', 'token', { cursor: Date.parse('2026-12-08T10:00:00Z') / 1000, fetcher });
  assert.equal(messages.length, 1);
  assert.equal(cursor, Date.parse('2026-12-08T11:00:00Z') / 1000);
});

test('Gmail mail already stored is not returned again at the cursor overlap', async () => {
  const { fetcher } = fakeFetch([
    [/labelIds=INBOX/, () => json({ messages: [{ id: 'g1' }] })],
    [/labelIds=SENT/, () => json({})],
    [/messages\/g1\?format=raw/, () => json({ raw: Buffer.from(raw('seen', 'a@example.test', 'Seen')).toString('base64url'), internalDate: '1800000000000' })],
  ]);
  const { messages, cursor } = await syncMailApi('gmail', 'token', { cursor: 1_800_000_000, fetcher, known: async (ids) => new Set(ids.filter((id) => id === '<seen@example.test>')) });
  assert.deepEqual(messages, []);
  assert.equal(cursor, 1_800_000_000);
});

test('sending goes through the provider API as a plain-text MIME message', async () => {
  const { fetcher, calls } = fakeFetch([
    [/gmail\/v1\/users\/me\/messages\/send/, () => json({ id: 'x' })],
    [/graph\.microsoft\.com\/v1\.0\/me\/sendMail/, () => new Response(null, { status: 202 })],
  ]);
  const mail = { to: ['ada@example.test'], subject: 'Hi', text: 'Hello Ada', toName: 'Ada' };
  const gmail = await sendMailApi('gmail', 'token', 'me@gmail.com', mail, '<fixed@gmail.com>', fetcher);
  assert.equal(gmail.sourceMessageId, '<fixed@gmail.com>');
  const sentRaw = Buffer.from(JSON.parse(String(calls[0].init?.body)).raw, 'base64url').toString('utf8');
  assert.match(sentRaw, /Message-ID: <fixed@gmail\.com>/i);
  assert.match(sentRaw, /To: Ada <ada@example\.test>/);
  await sendMailApi('outlook', 'token', 'me@outlook.com', mail, undefined, fetcher);
  assert.equal((calls[1].init?.headers as Record<string, string>)['content-type'], 'text/plain');
  assert.match(Buffer.from(String(calls[1].init?.body), 'base64').toString('utf8'), /Subject: Hi/);
});

test('disconnecting Gmail revokes the grant; Outlook has nothing to call', async () => {
  const { fetcher, calls } = fakeFetch([[/oauth2\.googleapis\.com\/revoke/, () => new Response(null, { status: 200 })]]);
  assert.equal(await revokeMailGrant('gmail', { refreshToken: 'rt' }, fetcher), true);
  assert.equal(new URLSearchParams(String(calls[0].init?.body)).get('token'), 'rt');
  assert.equal(await revokeMailGrant('outlook', { refreshToken: 'rt' }, fetcher), false);
});

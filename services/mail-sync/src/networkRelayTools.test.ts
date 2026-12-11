/** Agents reach the networks connected on the person's device, and hand them the steps only they can do (ADR 0048). */
import assert from 'node:assert/strict';
import test from 'node:test';

import { Account, AgentEnv } from './agentApi.js';

const user = '0b6f3c1e-8d2a-4e5f-9a7b-1c2d3e4f5a6b';
const post = '6f1c2a0e-6b1d-4c39-9d7e-2f4b8a1c0d11';
const client = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const action = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const hash = `0x${'ab'.repeat(20)}`;

function fakeAccount(reply: (method: string, url: URL, body: any) => unknown) {
  const calls: { method: string; url: URL; body: any }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    return Response.json(reply(method, url, body));
  }) as typeof fetch;
  const env = { SUPABASE_URL: 'https://db.test', SUPABASE_PUBLISHABLE_KEY: 'publishable', SIGN_IN_GATEWAY_URL: 'https://app.test/signin' } as AgentEnv;
  return { account: new Account(env, 'token', user, 'https://api.test'), calls, restore: () => { globalThis.fetch = realFetch; } };
}

const queued = (body: any) => [{ id: action, kind: body.kind, network: body.network, status: 'pending', result: null, error: null, created_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-10T00:00:00Z' }];

test('connect_network and open_in_app hand the person a link to the exact place, never a refusal', async () => {
  const { account, restore } = fakeAccount(() => []);
  try {
    const connect = await account.connectNetwork('farcaster');
    assert.equal(connect.action_required.url, 'https://app.test/settings/cross-posting?connect=farcaster');
    assert.equal(connect.action_required.appUrl, 'openmedia://settings/cross-posting?connect=farcaster');
    assert.match(connect.action_required.message, /never asks for a seed phrase/);
    await assert.rejects(() => account.connectNetwork('myspace'), /network must be one of/);
    const handOff = account.openInApp('passkeys', 'Add a passkey.');
    assert.equal(handOff.action_required.url, 'https://app.test/settings/passkeys');
    assert.match(handOff.action_required.message, /^Add a passkey\. Open this in Open Media/);
    assert.throws(() => account.openInApp('nowhere'), /setting must be one of/);
  } finally { restore(); }
});

test('list_connected_networks shows every destination, connected or not', async () => {
  const { account, restore } = fakeAccount(() => [{ network: 'farcaster', handle: '@sam', profile_url: 'https://farcaster.xyz/sam', posts_by_default: false, updated_at: '2026-12-10T00:00:00Z' }]);
  try {
    const { networks } = await account.connectedNetworks();
    const farcaster = networks.find((item) => item.network === 'farcaster')!;
    assert.deepEqual([farcaster.connected, farcaster.handle, farcaster.postsByDefault], [true, '@sam', false]);
    assert.equal(networks.find((item) => item.network === 'lens')!.connected, false);
    assert.equal(networks.find((item) => item.network === 'x')!.available, false, 'closed networks need Open Media’s own developer app');
    assert.equal(networks.length, 12);
  } finally { restore(); }
});

test('cross_post queues one action per connected network for the person’s app to sign', async () => {
  const { account, calls, restore } = fakeAccount((method, url, body) => {
    if (url.pathname === '/rest/v1/posts') return [{ id: post, client_id: client, body: 'Hello networks', author_id: user, removed_at: null }];
    if (url.pathname === '/rest/v1/network_connections') return url.searchParams.get('posts_by_default') ? [{ network: 'bluesky' }, { network: 'farcaster' }] : [{ network: 'bluesky' }];
    if (method === 'POST' && url.pathname === '/rest/v1/network_actions') return queued(body);
    return [];
  });
  try {
    const result = await account.crossPost(post, undefined);
    assert.deepEqual(result.actions.map((item) => item.network), ['bluesky', 'farcaster']);
    const inserts = calls.filter((call) => call.method === 'POST');
    assert.deepEqual(inserts[0].body.payload, { postId: post, clientId: client, text: 'Hello networks' });
    assert.equal(inserts[0].body.idempotency_key, `auto:cross_post:${post}:bluesky`, 'a retried call queues it once while it waits');
    assert.equal(calls.find((call) => call.url.pathname === '/rest/v1/posts')!.url.searchParams.get('author_id'), `eq.${user}`, 'only the person’s own posts');
    await assert.rejects(() => account.crossPost(post, ['myspace']), /networks must list/);
  } finally { restore(); }
});

test('a network that isn’t connected answers with the link to connect it', async () => {
  const { account, restore } = fakeAccount(() => []);
  try {
    await assert.rejects(() => account.interactOnNetwork('p', { network: 'farcaster', fid: 3, hash }, 'like', undefined), /isn’t connected.*settings\/cross-posting\?connect=farcaster/);
    await assert.rejects(() => account.interactOnNetwork('p', { network: 'farcaster', fid: 3 }, 'like', undefined), /target must be/);
  } finally { restore(); }
});

test('likes, replies, undos and disconnects are queued with checked payloads; only pending ones cancel', async () => {
  const { account, calls, restore } = fakeAccount((method, url, body) => {
    if (url.pathname === '/rest/v1/network_connections') return [{ network: 'farcaster' }];
    if (method === 'POST' && url.pathname === '/rest/v1/network_actions') return queued(body);
    if (method === 'PATCH' && url.pathname === '/rest/v1/network_actions') return [];
    return [];
  });
  try {
    const target = { network: 'farcaster', fid: 3, hash, junk: 'x' };
    await account.interactOnNetwork('farcaster:1', target, 'comment', 'Nice work');
    const comment = calls.filter((call) => call.method === 'POST').at(-1)!.body;
    assert.deepEqual(comment.payload, { postId: 'farcaster:1', target: { network: 'farcaster', fid: 3, hash }, interaction: 'comment', text: 'Nice work' });
    await assert.rejects(() => account.interactOnNetwork('farcaster:1', target, 'comment', undefined), /comment needs its text/);
    await account.undoOnNetwork('farcaster:1', target, 'like');
    assert.equal(calls.filter((call) => call.method === 'POST').at(-1)!.body.kind, 'undo');
    await account.disconnectNetwork('farcaster');
    assert.equal(calls.filter((call) => call.method === 'POST').at(-1)!.body.kind, 'disconnect');
    await assert.rejects(() => account.cancelNetworkAction(action), /haven’t started/);
    assert.equal(calls.at(-1)!.url.searchParams.get('status'), 'eq.pending');
  } finally { restore(); }
});

test('reports, GIFs and email attachments use what the app uses', async () => {
  const { account, calls, restore } = fakeAccount((_method, url) => {
    if (url.pathname === '/rest/v1/rpc/open_media_list_mail_messages') return [{ id: post, attachments: [{ filename: 'a.pdf', contentType: 'application/pdf', size: 10, storagePath: `${user}/m/a.pdf` }] }];
    if (url.pathname.startsWith('/storage/v1/object/sign/')) return { signedURL: '/object/sign/mail-attachments/x?token=t' };
    return null;
  });
  try {
    await account.reportComment(post, 'spam', 'ads');
    assert.deepEqual(calls.at(-1)!.body, { p_comment_id: post, p_reason: 'spam', p_details: 'ads' });
    await account.reportPerson(user, 'harassment', '');
    assert.equal(calls.at(-1)!.url.pathname, '/rest/v1/rpc/open_media_report_person');
    await assert.rejects(() => account.reportPerson(user, 'rude', ''), /harassment, spam or other/);
    const file = await account.emailAttachment(post, 0);
    assert.equal(file.url, 'https://db.test/storage/v1/object/sign/mail-attachments/x?token=t');
    assert.equal(calls.at(-1)!.url.pathname, `/storage/v1/object/sign/mail-attachments/${user}/m/a.pdf`);
    await assert.rejects(() => account.emailAttachment(post, 3), /1 attachment/);
  } finally { restore(); }
});

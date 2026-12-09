import { UserFacingError } from './errors.js';

/**
 * Cross-posting to closed networks through their official OAuth APIs (ADR 0033): X, Threads,
 * LinkedIn, Instagram and Facebook Pages. Each network needs Open Media's own developer app
 * there, whose secret only this server holds.
 *
 * The server is a pass-through. It builds the authorize URL, exchanges the code with the app
 * secret, and forwards posts. It stores nothing: the person's token goes back to their device,
 * which sends it with each post, as with every other network.
 */
export type SocialNetwork = 'x' | 'threads' | 'linkedin' | 'instagram' | 'facebook';
export const socialNetworks: SocialNetwork[] = ['x', 'threads', 'linkedin', 'instagram', 'facebook'];

export interface SocialOAuthEnv {
  X_CLIENT_ID?: string; X_CLIENT_SECRET?: string;
  THREADS_APP_ID?: string; THREADS_APP_SECRET?: string;
  LINKEDIN_CLIENT_ID?: string; LINKEDIN_CLIENT_SECRET?: string;
  INSTAGRAM_APP_ID?: string; INSTAGRAM_APP_SECRET?: string;
  FACEBOOK_APP_ID?: string; FACEBOOK_APP_SECRET?: string;
  /** Optional override of the LinkedIn API version (YYYYMM), so a version bump needs no new build. */
  LINKEDIN_API_VERSION?: string;
  CONVO_APP_ORIGIN: string;
}

const credentialNames: Record<SocialNetwork, [keyof SocialOAuthEnv, keyof SocialOAuthEnv]> = {
  x: ['X_CLIENT_ID', 'X_CLIENT_SECRET'],
  threads: ['THREADS_APP_ID', 'THREADS_APP_SECRET'],
  linkedin: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
  instagram: ['INSTAGRAM_APP_ID', 'INSTAGRAM_APP_SECRET'],
  facebook: ['FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET'],
};

const names: Record<SocialNetwork, string> = { x: 'X', threads: 'Threads', linkedin: 'LinkedIn', instagram: 'Instagram', facebook: 'Facebook' };
const graphVersion = 'v23.0';
/**
 * LinkedIn retires each API version about a year after release and then answers 426
 * (202510 was retired on 2026-10-15). Bump this, or set LINKEDIN_API_VERSION, before it lapses:
 * https://learn.microsoft.com/linkedin/marketing/versioning
 */
export const linkedInMaxCommentary = 3000;

export const defaultLinkedInVersion = '202611';

export function linkedInVersion(env?: Pick<SocialOAuthEnv, 'LINKEDIN_API_VERSION'>): string {
  const override = env?.LINKEDIN_API_VERSION?.trim();
  return override && /^20\d{2}(0[1-9]|1[0-2])$/.test(override) ? override : defaultLinkedInVersion;
}

export function isSocialNetwork(value: string): value is SocialNetwork {
  return (socialNetworks as string[]).includes(value);
}

function credentials(network: SocialNetwork, env: SocialOAuthEnv): { id: string; secret: string } | undefined {
  const [id, secret] = credentialNames[network].map((name) => env[name]);
  return id && secret ? { id, secret } : undefined;
}

/** Which networks this server can connect, for `/v1/social/status` (no secrets). */
export function socialStatus(env: SocialOAuthEnv): Record<SocialNetwork, boolean> {
  return Object.fromEntries(socialNetworks.map((network) => [network, Boolean(credentials(network, env))])) as Record<SocialNetwork, boolean>;
}

function appCredentials(network: SocialNetwork, env: SocialOAuthEnv) {
  const found = credentials(network, env);
  if (!found) throw new UserFacingError(`Open Media’s ${names[network]} app isn’t set up on this server yet.`);
  return found;
}

export function callbackURL(network: SocialNetwork, serverOrigin: string): string {
  return `${serverOrigin}/v1/social/${network}/callback`;
}

/** `omc_<32 hex>_<w|n>`: random, plus where the person's app is (web page or phone app). */
const statePattern = /^omc_[0-9a-f]{32}_(w|n)$/;

export function parseState(state: string | null): { client: 'web' | 'native' } | undefined {
  const match = state?.match(statePattern);
  return match ? { client: match[1] === 'n' ? 'native' : 'web' } : undefined;
}

export function authorizeURL(network: SocialNetwork, env: SocialOAuthEnv, serverOrigin: string, input: { state: string; challenge?: string }): string {
  if (!parseState(input.state)) throw new UserFacingError('That connect request isn’t valid. Try again.');
  const { id } = appCredentials(network, env);
  const redirect = callbackURL(network, serverOrigin);
  switch (network) {
    case 'x':
      if (!input.challenge || !/^[A-Za-z0-9_-]{43}$/.test(input.challenge)) throw new UserFacingError('That connect request isn’t valid. Try again.');
      return `https://x.com/i/oauth2/authorize?${new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: redirect, scope: 'tweet.read tweet.write users.read offline.access', state: input.state, code_challenge: input.challenge, code_challenge_method: 'S256' })}`;
    case 'threads':
      return `https://threads.net/oauth/authorize?${new URLSearchParams({ client_id: id, redirect_uri: redirect, scope: 'threads_basic,threads_content_publish', response_type: 'code', state: input.state })}`;
    case 'linkedin':
      return `https://www.linkedin.com/oauth/v2/authorization?${new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: redirect, state: input.state, scope: 'openid profile w_member_social' })}`;
    case 'instagram':
      return `https://www.instagram.com/oauth/authorize?${new URLSearchParams({ client_id: id, redirect_uri: redirect, response_type: 'code', scope: 'instagram_business_basic,instagram_business_content_publish', state: input.state })}`;
    case 'facebook':
      return `https://www.facebook.com/${graphVersion}/dialog/oauth?${new URLSearchParams({ client_id: id, redirect_uri: redirect, state: input.state, scope: 'pages_show_list,pages_manage_posts,pages_read_engagement', response_type: 'code' })}`;
  }
}

/** Where the network's redirect goes next: back into the app that started connecting. */
export function appReturnURL(env: SocialOAuthEnv, serverOrigin: string, params: URLSearchParams): string {
  const state = params.get('state');
  const parsed = parseState(state);
  if (!parsed) throw new UserFacingError('That sign-in didn’t come from Open Media.');
  const forward = new URLSearchParams({ state: state! });
  const code = params.get('code');
  if (code && code.length <= 2048) forward.set('code', code);
  else forward.set('error', params.get('error') === 'access_denied' || params.get('error_reason') === 'user_denied' ? 'access_denied' : 'failed');
  if (parsed.client === 'native') return `openmedia://oauth?${forward}`;
  const origin = env.CONVO_APP_ORIGIN && env.CONVO_APP_ORIGIN !== '*' ? env.CONVO_APP_ORIGIN.split(',')[0].trim() : serverOrigin;
  return `${origin.replace(/\/$/, '')}/auth?${forward}`;
}

// ---------- network calls ----------

export interface SocialSession {
  token: string;
  refreshToken?: string;
  /** Milliseconds since 1970. */
  expiresAt?: number;
  /** The account's (or Facebook Page's) ID on the network. */
  accountId: string;
  handle: string;
  profileURL?: string;
}

type Fetcher = typeof fetch;

async function call<T>(fetcher: Fetcher, network: SocialNetwork, url: string, init: RequestInit = {}): Promise<{ body: T; headers: Headers }> {
  const response = await fetcher(url, { ...init, headers: { accept: 'application/json', ...init.headers } });
  const text = await response.text();
  let body: unknown = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = {}; }
  if (response.status === 401) throw new UserFacingError(`Your ${names[network]} sign-in ended. Connect ${names[network]} again in Settings → Cross-posting.`);
  if (response.status === 426) throw new UserFacingError(`${names[network]} needs Open Media to update how it connects. Try again later.`);
  if (response.status === 429) throw new UserFacingError(`${names[network]} is limiting posts right now. Try again later.`);
  if (!response.ok) {
    const record = body as { error?: { message?: string } | string; detail?: string; message?: string; error_description?: string };
    const detail = typeof record.error === 'object' ? record.error?.message : record.error_description ?? record.detail ?? record.message ?? record.error;
    throw new UserFacingError(detail && detail.length < 200 ? `${names[network]}: ${detail}` : `${names[network]} didn’t accept that. Try again.`);
  }
  return { body: body as T, headers: response.headers };
}

const form = (values: Record<string, string>) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(values).toString() });
const basic = (id: string, secret: string) => `Basic ${btoa(`${id}:${secret}`)}`;
const expiry = (seconds?: number) => seconds ? Date.now() + seconds * 1000 : undefined;

/**
 * A person who manages several Facebook Pages chooses one. The device holds the user token only
 * while choosing; the chosen Page's own token is what it keeps.
 */
export interface FacebookPageChoice { choosePage: { userToken: string; pages: { id: string; name: string }[] } }

async function facebookPages(fetcher: Fetcher, userToken: string) {
  return (await call<{ data?: { id: string; name: string; access_token: string }[] }>(fetcher, 'facebook', `https://graph.facebook.com/${graphVersion}/me/accounts?${new URLSearchParams({ fields: 'id,name,access_token', limit: '50', access_token: userToken })}`)).body.data ?? [];
}

const pageSession = (page: { id: string; name: string; access_token: string }): SocialSession => ({ token: page.access_token, accountId: page.id, handle: page.name, profileURL: `https://www.facebook.com/${page.id}` });

/** The session for the Page the person chose from a `FacebookPageChoice`. */
export async function chooseFacebookPage(userToken: string, pageId: string, fetcher: Fetcher = fetch): Promise<SocialSession> {
  const page = (await facebookPages(fetcher, userToken)).find((item) => item.id === pageId);
  if (!page) throw new UserFacingError('That Page isn’t one you manage. Connect Facebook again.');
  return pageSession(page);
}

export async function exchangeCode(network: SocialNetwork, env: SocialOAuthEnv, serverOrigin: string, input: { code: string; verifier?: string }, fetcher: Fetcher = fetch): Promise<SocialSession | FacebookPageChoice> {
  const { id, secret } = appCredentials(network, env);
  const redirect = callbackURL(network, serverOrigin);
  switch (network) {
    case 'x': {
      if (!input.verifier) throw new UserFacingError('That connect request isn’t valid. Try again.');
      const token = (await call<{ access_token: string; refresh_token?: string; expires_in?: number }>(fetcher, network, 'https://api.x.com/2/oauth2/token', { ...form({ code: input.code, grant_type: 'authorization_code', redirect_uri: redirect, code_verifier: input.verifier, client_id: id }), headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic(id, secret) } })).body;
      const me = (await call<{ data: { id: string; username: string } }>(fetcher, network, 'https://api.x.com/2/users/me', { headers: { authorization: `Bearer ${token.access_token}` } })).body.data;
      return { token: token.access_token, refreshToken: token.refresh_token, expiresAt: expiry(token.expires_in), accountId: me.id, handle: `@${me.username}`, profileURL: `https://x.com/${me.username}` };
    }
    case 'threads': {
      const short = (await call<{ access_token: string }>(fetcher, network, 'https://graph.threads.net/oauth/access_token', form({ client_id: id, client_secret: secret, code: input.code, grant_type: 'authorization_code', redirect_uri: redirect }))).body;
      const long = (await call<{ access_token: string; expires_in?: number }>(fetcher, network, `https://graph.threads.net/access_token?${new URLSearchParams({ grant_type: 'th_exchange_token', client_secret: secret, access_token: short.access_token })}`)).body;
      const me = (await call<{ id: string; username: string }>(fetcher, network, `https://graph.threads.net/v1.0/me?${new URLSearchParams({ fields: 'id,username', access_token: long.access_token })}`)).body;
      return { token: long.access_token, expiresAt: expiry(long.expires_in), accountId: me.id, handle: `@${me.username}`, profileURL: `https://www.threads.net/@${me.username}` };
    }
    case 'linkedin': {
      const token = (await call<{ access_token: string; expires_in?: number; refresh_token?: string }>(fetcher, network, 'https://www.linkedin.com/oauth/v2/accessToken', form({ grant_type: 'authorization_code', code: input.code, redirect_uri: redirect, client_id: id, client_secret: secret }))).body;
      const me = (await call<{ sub: string; name?: string }>(fetcher, network, 'https://api.linkedin.com/v2/userinfo', { headers: { authorization: `Bearer ${token.access_token}` } })).body;
      return { token: token.access_token, refreshToken: token.refresh_token, expiresAt: expiry(token.expires_in), accountId: me.sub, handle: me.name ?? 'LinkedIn member' };
    }
    case 'instagram': {
      const short = (await call<{ access_token: string }>(fetcher, network, 'https://api.instagram.com/oauth/access_token', form({ client_id: id, client_secret: secret, grant_type: 'authorization_code', redirect_uri: redirect, code: input.code }))).body;
      const long = (await call<{ access_token: string; expires_in?: number }>(fetcher, network, `https://graph.instagram.com/access_token?${new URLSearchParams({ grant_type: 'ig_exchange_token', client_secret: secret, access_token: short.access_token })}`)).body;
      const me = (await call<{ user_id: string; username: string }>(fetcher, network, `https://graph.instagram.com/${graphVersion}/me?${new URLSearchParams({ fields: 'user_id,username', access_token: long.access_token })}`)).body;
      return { token: long.access_token, expiresAt: expiry(long.expires_in), accountId: me.user_id, handle: `@${me.username}`, profileURL: `https://www.instagram.com/${me.username}` };
    }
    case 'facebook': {
      const short = (await call<{ access_token: string }>(fetcher, network, `https://graph.facebook.com/${graphVersion}/oauth/access_token?${new URLSearchParams({ client_id: id, client_secret: secret, redirect_uri: redirect, code: input.code })}`)).body;
      const long = (await call<{ access_token: string }>(fetcher, network, `https://graph.facebook.com/${graphVersion}/oauth/access_token?${new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: id, client_secret: secret, fb_exchange_token: short.access_token })}`)).body;
      // Facebook lets apps post to Pages only, never to personal profiles. One Page: use it; several: the person chooses.
      const pages = await facebookPages(fetcher, long.access_token);
      if (!pages.length) throw new UserFacingError('Facebook lets apps post only to Pages, and this account doesn’t manage one.');
      if (pages.length === 1) return pageSession(pages[0]);
      return { choosePage: { userToken: long.access_token, pages: pages.map(({ id, name }) => ({ id, name })) } };
    }
  }
}

/** X tokens last two hours; the device refreshes through here. Other networks' tokens are long-lived. */
export async function refreshSession(network: SocialNetwork, env: SocialOAuthEnv, session: SocialSession, fetcher: Fetcher = fetch): Promise<SocialSession> {
  // X and LinkedIn refresh with a refresh token; Threads and Instagram extend the access token itself.
  if (!session.refreshToken && (network === 'x' || network === 'linkedin')) throw new UserFacingError(`Your ${names[network]} sign-in ended. Connect ${names[network]} again in Settings → Cross-posting.`);
  const { id, secret } = appCredentials(network, env);
  if (network === 'x') {
    const token = (await call<{ access_token: string; refresh_token?: string; expires_in?: number }>(fetcher, network, 'https://api.x.com/2/oauth2/token', { ...form({ grant_type: 'refresh_token', refresh_token: session.refreshToken!, client_id: id }), headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic(id, secret) } })).body;
    return { ...session, token: token.access_token, refreshToken: token.refresh_token ?? session.refreshToken, expiresAt: expiry(token.expires_in) };
  }
  if (network === 'linkedin') {
    const token = (await call<{ access_token: string; refresh_token?: string; expires_in?: number }>(fetcher, network, 'https://www.linkedin.com/oauth/v2/accessToken', form({ grant_type: 'refresh_token', refresh_token: session.refreshToken!, client_id: id, client_secret: secret }))).body;
    return { ...session, token: token.access_token, refreshToken: token.refresh_token ?? session.refreshToken, expiresAt: expiry(token.expires_in) };
  }
  // Threads and Instagram tokens last 60 days and can be extended once they are a day old.
  if (network === 'threads' || network === 'instagram') {
    const url = network === 'threads'
      ? `https://graph.threads.net/refresh_access_token?${new URLSearchParams({ grant_type: 'th_refresh_token', access_token: session.token })}`
      : `https://graph.instagram.com/refresh_access_token?${new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: session.token })}`;
    const token = (await call<{ access_token: string; expires_in?: number }>(fetcher, network, url)).body;
    return { ...session, token: token.access_token, expiresAt: expiry(token.expires_in) };
  }
  return session;
}

/** Refresh ahead of time: X within a minute of expiry, 60-day tokens in their last week. */
export function needsRefresh(network: SocialNetwork, session: SocialSession, now = Date.now()): boolean {
  if (!session.expiresAt) return false;
  const margin = network === 'threads' || network === 'instagram' ? 7 * 24 * 3600_000 : 60_000;
  return session.expiresAt < now + margin;
}

/**
 * Disconnecting also withdraws Open Media's access on the network where it can: X revokes the
 * token, Facebook removes the app's permissions. Others are revoked in the network's own settings.
 */
export async function revokeSocial(network: SocialNetwork, env: SocialOAuthEnv, session: SocialSession, fetcher: Fetcher = fetch): Promise<boolean> {
  const found = credentials(network, env);
  if (!found) return false;
  if (network === 'x') {
    const response = await fetcher('https://api.x.com/2/oauth2/revoke', { ...form({ token: session.refreshToken ?? session.token, token_type_hint: session.refreshToken ? 'refresh_token' : 'access_token', client_id: found.id }), headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic(found.id, found.secret) } }).catch(() => undefined);
    return Boolean(response?.ok);
  }
  if (network === 'facebook') {
    // A Page token can remove the app from the person who granted it.
    const response = await fetcher(`https://graph.facebook.com/${graphVersion}/me/permissions?${new URLSearchParams({ access_token: session.token })}`, { method: 'DELETE' }).catch(() => undefined);
    return Boolean(response?.ok);
  }
  return false;
}

// ---------- Meta data deletion and deauthorization (Threads, Instagram, Facebook) ----------

export type MetaNetwork = 'threads' | 'instagram' | 'facebook';
export const metaNetworks: MetaNetwork[] = ['threads', 'instagram', 'facebook'];

function base64urlBytes(value: string): Uint8Array<ArrayBuffer> {
  const normal = value.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(normal + '='.repeat((4 - (normal.length % 4)) % 4)), (char) => char.charCodeAt(0));
}

/**
 * Verifies Meta's `signed_request` (HMAC-SHA256 over the payload with the app secret) and returns
 * its `user_id`. Undefined when the signature, algorithm or payload is wrong.
 */
export async function parseSignedRequest(signedRequest: string, appSecret: string): Promise<{ userId: string } | undefined> {
  const [signature, payload] = signedRequest.split('.');
  if (!signature || !payload || signedRequest.length > 4096) return undefined;
  try {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(appSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('HMAC', key, base64urlBytes(signature), new TextEncoder().encode(payload));
    if (!valid) return undefined;
    const data = JSON.parse(new TextDecoder().decode(base64urlBytes(payload))) as { algorithm?: string; user_id?: unknown };
    if (data.algorithm?.toUpperCase() !== 'HMAC-SHA256' || (typeof data.user_id !== 'string' && typeof data.user_id !== 'number')) return undefined;
    return { userId: String(data.user_id) };
  } catch {
    return undefined;
  }
}

/**
 * Meta's data deletion callback. Open Media's server stores nothing from these networks (the
 * token lives on the person's device), so there is nothing to delete here; the answer is a
 * confirmation code and a page that says so. The code is derived, not stored.
 */
export async function metaDataDeletion(network: MetaNetwork, env: SocialOAuthEnv, serverOrigin: string, signedRequest: string): Promise<{ url: string; confirmation_code: string } | undefined> {
  const found = credentials(network, env);
  if (!found) return undefined;
  const parsed = await parseSignedRequest(signedRequest, found.secret);
  if (!parsed) return undefined;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${network}:${parsed.userId}`)));
  const code = `om-${network.slice(0, 2)}-${[...digest.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  return { url: `${serverOrigin}/v1/social/${network}/data-deletion?code=${code}`, confirmation_code: code };
}

/** The page Meta links people to after a deletion request. */
export function metaDeletionStatusPage(network: MetaNetwork, code: string | null): string {
  const name = names[network];
  const safe = code && /^om-[a-z]{2}-[0-9a-f]{16}$/.test(code) ? code : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name} data deletion · Open Media</title><style>body{font:16px/1.5 -apple-system,system-ui,sans-serif;max-width:560px;margin:12vh auto;padding:0 20px;color:#111}small{color:#666}</style></head><body><h1>${name} data deletion</h1><p><strong>Complete.</strong> Open Media’s servers keep no data from ${name}: your ${name} sign-in is stored only on your own device, and posts you shared to ${name} live on ${name}.</p><p>To remove the sign-in from your device, open Open Media and choose Settings → Cross-posting → ${name} → Disconnect. To delete your Open Media account and everything in it, choose Profile → Delete account.</p>${safe ? `<p><small>Confirmation code: ${safe}</small></p>` : ''}</body></html>`;
}

export interface SocialPostInput { text: string; videoUrl?: string }

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function publishSocial(network: SocialNetwork, session: SocialSession, post: SocialPostInput, fetcher: Fetcher = fetch, env?: Pick<SocialOAuthEnv, 'LINKEDIN_API_VERSION'>): Promise<{ externalId: string; url?: string }> {
  const text = post.text.slice(0, 63_206);
  switch (network) {
    case 'x': {
      const created = (await call<{ data: { id: string } }>(fetcher, network, 'https://api.x.com/2/tweets', { method: 'POST', headers: { authorization: `Bearer ${session.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ text }) })).body.data;
      return { externalId: created.id, url: `https://x.com/${session.handle.replace(/^@/, '')}/status/${created.id}` };
    }
    case 'threads': {
      const container = (await call<{ id: string }>(fetcher, network, `https://graph.threads.net/v1.0/me/threads`, form({ media_type: 'TEXT', text, access_token: session.token }))).body;
      // Threads asks apps to wait until the container is ready before publishing it.
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const status = await call<{ status?: string }>(fetcher, network, `https://graph.threads.net/v1.0/${container.id}?${new URLSearchParams({ fields: 'status', access_token: session.token })}`).then((result) => result.body.status, () => undefined);
        if (!status || status === 'FINISHED' || status === 'PUBLISHED') break;
        if (status === 'ERROR' || status === 'EXPIRED') throw new UserFacingError('Threads couldn’t prepare the post. Try again.');
        await wait(1000);
      }
      const published = (await call<{ id: string }>(fetcher, network, `https://graph.threads.net/v1.0/me/threads_publish`, form({ creation_id: container.id, access_token: session.token }))).body;
      const permalink = await call<{ permalink?: string }>(fetcher, network, `https://graph.threads.net/v1.0/${published.id}?${new URLSearchParams({ fields: 'permalink', access_token: session.token })}`).then((result) => result.body.permalink, () => undefined);
      return { externalId: published.id, url: permalink };
    }
    case 'linkedin': {
      // LinkedIn counts the escaped text, so check it after escaping (Posts API: FIELD_LENGTH_TOO_LONG).
      const commentary = linkedInCommentary(text, post.videoUrl);
      if (commentary.length > linkedInMaxCommentary) throw new UserFacingError(`LinkedIn posts can be up to ${linkedInMaxCommentary.toLocaleString('en-US')} characters, including LinkedIn’s formatting. Shorten it a little.`);
      const created = await call(fetcher, network, 'https://api.linkedin.com/rest/posts', {
        method: 'POST',
        headers: { authorization: `Bearer ${session.token}`, 'content-type': 'application/json', 'LinkedIn-Version': linkedInVersion(env), 'X-Restli-Protocol-Version': '2.0.0' },
        body: JSON.stringify({ author: `urn:li:person:${session.accountId}`, commentary, visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false }),
      });
      const urn = created.headers.get('x-restli-id') ?? '';
      return { externalId: urn, url: urn ? `https://www.linkedin.com/feed/update/${encodeURIComponent(urn)}/` : undefined };
    }
    case 'instagram': {
      if (!post.videoUrl) throw new UserFacingError('Instagram posts need a video.');
      const base = `https://graph.instagram.com/${graphVersion}`;
      const container = (await call<{ id: string }>(fetcher, network, `${base}/${session.accountId}/media`, form({ media_type: 'REELS', video_url: post.videoUrl, caption: text, access_token: session.token }))).body;
      // Instagram downloads and processes the video before it can be published.
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const status = (await call<{ status_code?: string }>(fetcher, network, `${base}/${container.id}?${new URLSearchParams({ fields: 'status_code', access_token: session.token })}`)).body.status_code;
        if (status === 'FINISHED') break;
        if (status === 'ERROR' || status === 'EXPIRED') throw new UserFacingError('Instagram couldn’t process the video.');
        if (attempt === 19) throw new UserFacingError('Instagram is still processing the video. Try again in a minute.');
        await wait(3000);
      }
      const published = (await call<{ id: string }>(fetcher, network, `${base}/${session.accountId}/media_publish`, form({ creation_id: container.id, access_token: session.token }))).body;
      const permalink = await call<{ permalink?: string }>(fetcher, network, `${base}/${published.id}?${new URLSearchParams({ fields: 'permalink', access_token: session.token })}`).then((result) => result.body.permalink, () => undefined);
      return { externalId: published.id, url: permalink };
    }
    case 'facebook': {
      const created = (await call<{ id: string }>(fetcher, network, `https://graph.facebook.com/${graphVersion}/${session.accountId}/feed`, form({ message: text, access_token: session.token }))).body;
      return { externalId: created.id, url: `https://www.facebook.com/${created.id}` };
    }
  }
}

/** LinkedIn's "little text" format treats these characters as markup unless escaped. */
export function escapeLinkedIn(text: string): string {
  return text.replace(/[\\|{}@[\]()<>#*_~]/g, (char) => `\\${char}`);
}

const linkedInMarkup = /(^|[\s(])#([\p{L}\p{N}_]+)|([\\|{}@[\]()<>#*_~])/gu;

/**
 * A post's text in LinkedIn's "little text" format: every reserved character escaped, links
 * included (LinkedIn requires it and still links them), hashtags kept as real hashtags, and a
 * video as a link to Open Media's copy (this integration posts text only).
 */
export function linkedInCommentary(text: string, videoUrl?: string): string {
  const full = videoUrl && !text.includes(videoUrl) ? `${text.trimEnd()}${text.trim() ? '\n\n' : ''}${videoUrl}` : text;
  return full.replace(linkedInMarkup, (_match, before: string | undefined, tag: string | undefined, char: string | undefined) =>
    tag !== undefined ? `${escapeLinkedIn(before ?? '')}{hashtag|\\#|${escapeLinkedIn(tag)}}` : `\\${char}`);
}

export function parseSession(value: unknown): SocialSession {
  const record = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const text = (key: string, max = 4096) => typeof record[key] === 'string' && (record[key] as string).length <= max ? record[key] as string : undefined;
  const token = text('token'); const accountId = text('accountId', 256); const handle = text('handle', 256);
  if (!token || !accountId || !handle) throw new UserFacingError('Connect this network again in Settings → Cross-posting.');
  return { token, accountId, handle, refreshToken: text('refreshToken'), expiresAt: typeof record.expiresAt === 'number' ? record.expiresAt : undefined, profileURL: text('profileURL', 512) };
}

export function parsePost(value: unknown): SocialPostInput {
  const record = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const text = typeof record.text === 'string' ? record.text : '';
  const videoUrl = typeof record.videoUrl === 'string' && /^https:\/\/[^\s]{1,2040}$/.test(record.videoUrl) ? record.videoUrl : undefined;
  if (!text.trim() && !videoUrl) throw new UserFacingError('There is nothing to post.');
  if (text.length > 63_206) throw new UserFacingError('That post is too long.');
  return { text, videoUrl };
}

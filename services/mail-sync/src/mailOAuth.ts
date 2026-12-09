import MailComposer from 'nodemailer/lib/mail-composer';
import { simpleParser } from 'mailparser';

import { UserFacingError } from './errors.js';
import { bodyTextOf } from './mailBody.js';
import { collectAttachments, collectRemoteImages } from './mailMedia.js';
import { messageDate } from './pop3.js';
import { verifySender } from './senderVerification.js';
import { appReturnURL, parseState, SocialOAuthEnv } from './socialOAuth.js';
import { toWithName } from './smtp.js';
import { OutgoingMail, SyncedMessage } from './types.js';

/**
 * Gmail and Outlook through their official APIs (ADR 0047), for people who'd rather sign in than
 * make an app password. It also avoids IMAP to Gmail, which stalls in the Workers runtime.
 *
 * - Scopes are the least that work: Gmail read-only + send, Microsoft Mail.Read + Mail.Send.
 *   Nothing here can delete, label, move or mark mail on the provider; read state stays in Open Media.
 * - Open Media's app secret is a Worker secret. The person's refresh token is encrypted at rest
 *   like an IMAP password and never returned to any client. Access tokens live for one request.
 * - Mail is read as raw MIME and parsed by the same code as IMAP mail, so it looks the same.
 */
export type MailOAuthProvider = 'gmail' | 'outlook';
export const mailOAuthProviders: MailOAuthProvider[] = ['gmail', 'outlook'];

export interface MailOAuthEnv extends Pick<SocialOAuthEnv, 'CONVO_APP_ORIGIN'> {
  GOOGLE_MAIL_CLIENT_ID?: string; GOOGLE_MAIL_CLIENT_SECRET?: string;
  MICROSOFT_MAIL_CLIENT_ID?: string; MICROSOFT_MAIL_CLIENT_SECRET?: string;
}

const names: Record<MailOAuthProvider, string> = { gmail: 'Gmail', outlook: 'Outlook' };
export const mailOAuthHosts: Record<MailOAuthProvider, string> = { gmail: 'gmail.googleapis.com', outlook: 'graph.microsoft.com' };

export const mailOAuthScopes: Record<MailOAuthProvider, string> = {
  gmail: 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send',
  outlook: 'openid email offline_access User.Read Mail.Read Mail.Send',
};

export function isMailOAuthProvider(value: string): value is MailOAuthProvider {
  return (mailOAuthProviders as string[]).includes(value);
}

function credentials(provider: MailOAuthProvider, env: MailOAuthEnv): { id: string; secret: string } | undefined {
  const [id, secret] = provider === 'gmail'
    ? [env.GOOGLE_MAIL_CLIENT_ID, env.GOOGLE_MAIL_CLIENT_SECRET]
    : [env.MICROSOFT_MAIL_CLIENT_ID, env.MICROSOFT_MAIL_CLIENT_SECRET];
  return id && secret ? { id, secret } : undefined;
}

function appCredentials(provider: MailOAuthProvider, env: MailOAuthEnv) {
  const found = credentials(provider, env);
  if (!found) throw new UserFacingError(`Signing in with ${names[provider]} isn’t set up on this server yet. Connect it with an app password instead.`);
  return found;
}

/** Which providers this server can connect, for `/v1/mail-oauth/status` (no secrets). */
export function mailOAuthStatus(env: MailOAuthEnv): Record<MailOAuthProvider, boolean> {
  return { gmail: Boolean(credentials('gmail', env)), outlook: Boolean(credentials('outlook', env)) };
}

export function mailCallbackURL(provider: MailOAuthProvider, serverOrigin: string): string {
  return `${serverOrigin}/v1/mail-oauth/${provider}/callback`;
}

/** The provider's consent page. PKCE (S256) with a verifier only the person's device holds. */
export function mailAuthorizeURL(provider: MailOAuthProvider, env: MailOAuthEnv, serverOrigin: string, input: { state: string; challenge?: string; loginHint?: string }): string {
  if (!parseState(input.state) || !input.challenge || !/^[A-Za-z0-9_-]{43}$/.test(input.challenge)) throw new UserFacingError('That connect request isn’t valid. Try again.');
  const { id } = appCredentials(provider, env);
  const params = new URLSearchParams({
    client_id: id, redirect_uri: mailCallbackURL(provider, serverOrigin), response_type: 'code', scope: mailOAuthScopes[provider],
    state: input.state, code_challenge: input.challenge, code_challenge_method: 'S256',
  });
  const hint = input.loginHint && /^[^\s@]{1,64}@[^\s@]{1,253}$/.test(input.loginHint) ? input.loginHint : undefined;
  if (hint) params.set('login_hint', hint);
  if (provider === 'gmail') {
    // offline + consent: Google returns a refresh token only on a fresh consent.
    params.set('access_type', 'offline'); params.set('prompt', 'consent'); params.set('include_granted_scopes', 'false');
    return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  }
  params.set('prompt', 'select_account');
  return `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${params}`;
}

/** The provider's redirect goes back into the app that started connecting, like cross-posting. */
export const mailAppReturnURL = appReturnURL;

/** What is encrypted into `encrypted_secret`. Never leaves the server. */
export interface MailOAuthSecret {
  refreshToken: string;
  accessToken?: string;
  /** Milliseconds since 1970. */
  expiresAt?: number;
}

export function serializeSecret(secret: MailOAuthSecret): string {
  return JSON.stringify({ v: 1, r: secret.refreshToken, a: secret.accessToken, e: secret.expiresAt });
}

export function parseSecret(value: string): MailOAuthSecret {
  try {
    const record = JSON.parse(value) as { v?: number; r?: unknown; a?: unknown; e?: unknown };
    if (record.v === 1 && typeof record.r === 'string' && record.r) {
      return { refreshToken: record.r, accessToken: typeof record.a === 'string' ? record.a : undefined, expiresAt: typeof record.e === 'number' ? record.e : undefined };
    }
  } catch { /* fall through */ }
  throw new UserFacingError('Connect this mailbox again in Settings → Email.');
}

type Fetcher = typeof fetch;

async function call<T>(fetcher: Fetcher, provider: MailOAuthProvider, url: string, init: RequestInit = {}, kind: 'json' | 'text' = 'json'): Promise<T> {
  const response = await fetcher(url, { ...init, headers: { accept: kind === 'json' ? 'application/json' : '*/*', ...init.headers } });
  const text = await response.text();
  if (response.status === 401 || (response.status === 400 && /invalid_grant/.test(text))) {
    throw new UserFacingError(`Your ${names[provider]} sign-in ended. Connect ${names[provider]} again in Settings → Email.`);
  }
  if (response.status === 403) throw new UserFacingError(`${names[provider]} didn’t allow that. Connect ${names[provider]} again and approve reading and sending mail.`);
  if (response.status === 429) throw new UserFacingError(`${names[provider]} is limiting requests right now. Try again in a minute.`);
  if (!response.ok) throw new UserFacingError(`${names[provider]} didn’t answer. Try again.`);
  if (kind === 'text') return text as T;
  try { return (text ? JSON.parse(text) : {}) as T; } catch { throw new UserFacingError(`${names[provider]} didn’t answer. Try again.`); }
}

const tokenURL: Record<MailOAuthProvider, string> = {
  gmail: 'https://oauth2.googleapis.com/token',
  outlook: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
};

interface TokenResponse { access_token: string; refresh_token?: string; expires_in?: number }

const form = (values: Record<string, string>): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(values).toString() });
const expiry = (seconds?: number) => Date.now() + (seconds ?? 3600) * 1000;

/** Exchanges the code and finds the mailbox's address. */
export async function exchangeMailCode(provider: MailOAuthProvider, env: MailOAuthEnv, serverOrigin: string, input: { code: string; verifier: string }, fetcher: Fetcher = fetch): Promise<{ email: string; secret: MailOAuthSecret }> {
  const { id, secret } = appCredentials(provider, env);
  const token = await call<TokenResponse>(fetcher, provider, tokenURL[provider], form({
    client_id: id, client_secret: secret, code: input.code, code_verifier: input.verifier,
    grant_type: 'authorization_code', redirect_uri: mailCallbackURL(provider, serverOrigin),
    ...(provider === 'outlook' ? { scope: mailOAuthScopes.outlook } : {}),
  }));
  if (!token.refresh_token) throw new UserFacingError(`${names[provider]} didn’t allow Open Media to keep your mail in sync. Connect again and approve every permission.`);
  const auth = { authorization: `Bearer ${token.access_token}` };
  const email = provider === 'gmail'
    ? (await call<{ emailAddress?: string }>(fetcher, provider, 'https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: auth })).emailAddress
    : await call<{ mail?: string | null; userPrincipalName?: string }>(fetcher, provider, 'https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName', { headers: auth }).then((me) => me.mail || me.userPrincipalName);
  if (!email || !/^[^\s@]{1,64}@[^\s@]{1,253}$/.test(email)) throw new UserFacingError(`${names[provider]} didn’t say which mailbox this is. Try again.`);
  return { email: email.toLowerCase(), secret: { refreshToken: token.refresh_token, accessToken: token.access_token, expiresAt: expiry(token.expires_in) } };
}

/**
 * A usable access token. Returns `changed` when it refreshed, so the caller stores the new secret
 * (Microsoft rotates the refresh token every time).
 */
export async function accessToken(provider: MailOAuthProvider, env: MailOAuthEnv, current: MailOAuthSecret, fetcher: Fetcher = fetch): Promise<{ token: string; secret: MailOAuthSecret; changed: boolean }> {
  if (current.accessToken && current.expiresAt && current.expiresAt > Date.now() + 60_000) return { token: current.accessToken, secret: current, changed: false };
  const { id, secret } = appCredentials(provider, env);
  const token = await call<TokenResponse>(fetcher, provider, tokenURL[provider], form({
    client_id: id, client_secret: secret, grant_type: 'refresh_token', refresh_token: current.refreshToken,
    ...(provider === 'outlook' ? { scope: mailOAuthScopes.outlook } : {}),
  }));
  const next = { refreshToken: token.refresh_token ?? current.refreshToken, accessToken: token.access_token, expiresAt: expiry(token.expires_in) };
  return { token: token.access_token, secret: next, changed: true };
}

/** Best effort: Google revokes the grant; Microsoft has no per-app revoke endpoint for delegated tokens. */
export async function revokeMailGrant(provider: MailOAuthProvider, secret: MailOAuthSecret, fetcher: Fetcher = fetch): Promise<boolean> {
  if (provider !== 'gmail') return false;
  const response = await fetcher('https://oauth2.googleapis.com/revoke', form({ token: secret.refreshToken })).catch(() => undefined);
  return Boolean(response?.ok);
}

// ---------- sync ----------

/** `a1.<seconds>`: the newest mail time seen, so the next sync asks only for later mail. */
export function formatApiCursor(seconds: number): string {
  return `a1.${Math.max(0, Math.floor(seconds))}`;
}

export function parseApiCursor(value: string | null | undefined): number | undefined {
  const match = value?.match(/^a1\.(\d{1,12})$/);
  return match ? Number(match[1]) : undefined;
}

/** Per folder and sync, which keeps one request well inside the Worker's subrequest budget. */
export const apiSyncLimit = 20;

/** `messageId` is the Message-ID header when the list gives it (Graph does), to skip stored mail before downloading. */
interface Listed { id: string; mailbox: 'INBOX' | 'Sent'; messageId?: string }

async function listGmail(token: string, since: number | undefined, fetcher: Fetcher): Promise<Listed[]> {
  const listed: Listed[] = [];
  for (const [label, mailbox] of [['INBOX', 'INBOX'], ['SENT', 'Sent']] as const) {
    const params = new URLSearchParams({ labelIds: label, maxResults: String(apiSyncLimit) });
    // Gmail's `after:` takes seconds; one second back so mail in the same second isn't missed (dedupe drops repeats).
    if (since) params.set('q', `after:${Math.max(0, since - 1)}`);
    const page = await call<{ messages?: { id: string }[] }>(fetcher, 'gmail', `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params}`, { headers: { authorization: `Bearer ${token}` } });
    for (const message of page.messages ?? []) if (/^[A-Za-z0-9_-]{1,64}$/.test(message.id)) listed.push({ id: message.id, mailbox });
  }
  return listed;
}

async function listOutlook(token: string, since: number | undefined, fetcher: Fetcher): Promise<Listed[]> {
  const listed: Listed[] = [];
  for (const [folder, mailbox] of [['inbox', 'INBOX'], ['sentitems', 'Sent']] as const) {
    const params = new URLSearchParams({ $select: 'id,internetMessageId', $top: String(apiSyncLimit), $orderby: 'receivedDateTime desc' });
    if (since) params.set('$filter', `receivedDateTime ge ${new Date((since - 1) * 1000).toISOString()}`);
    const page = await call<{ value?: { id: string; internetMessageId?: string }[] }>(fetcher, 'outlook', `https://graph.microsoft.com/v1.0/me/mailFolders/${folder}/messages?${params}`, { headers: { authorization: `Bearer ${token}` } });
    for (const message of page.value ?? []) if (/^[A-Za-z0-9_=+/-]{1,512}$/.test(message.id)) listed.push({ id: message.id, mailbox, messageId: message.internetMessageId && message.internetMessageId.length <= 998 ? message.internetMessageId : undefined });
  }
  return listed;
}

function base64urlToBytes(value: string): Uint8Array {
  const normal = value.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(normal + '='.repeat((4 - (normal.length % 4)) % 4)), (char) => char.charCodeAt(0));
}

async function rawMessage(provider: MailOAuthProvider, token: string, id: string, fetcher: Fetcher): Promise<Buffer> {
  const headers = { authorization: `Bearer ${token}` };
  if (provider === 'gmail') {
    const message = await call<{ raw?: string }>(fetcher, provider, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=raw`, { headers });
    return Buffer.from(base64urlToBytes(message.raw ?? ''));
  }
  return Buffer.from(await call<string>(fetcher, provider, `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(id)}/$value`, { headers }, 'text'), 'utf8');
}

const addressText = (list: unknown): string[] => {
  const items = Array.isArray(list) ? list : list ? [list] : [];
  return items.map((item) => (item as { text?: string }).text ?? '').filter(Boolean);
};

/** Parses raw MIME exactly as IMAP and POP mail are parsed. */
export async function toSyncedMessage(source: Buffer, mailbox: string, fallbackId: string): Promise<SyncedMessage> {
  const parsed = await simpleParser(source);
  const brand = mailbox !== 'Sent' ? await verifySender(parsed.from?.value[0]?.address ?? '', parsed.headerLines) : { verified: false };
  return {
    sourceMessageId: parsed.messageId ?? fallbackId,
    mailbox, subject: parsed.subject ?? '',
    from: parsed.from?.text ?? '',
    to: [...addressText(parsed.to), ...addressText(parsed.cc)],
    sentAt: messageDate(parsed).toISOString(),
    text: bodyTextOf(parsed),
    senderVerified: brand.verified, senderLogoUrl: (brand as { logoUrl?: string }).logoUrl,
    remoteImages: collectRemoteImages(parsed.html), attachments: collectAttachments(parsed.attachments),
    inReplyTo: parsed.inReplyTo,
  };
}

export interface ApiSyncOptions {
  cursor?: number;
  /** Message-IDs already stored, so they aren't downloaded again. Keyed by the provider's id here. */
  known?: (providerIds: string[]) => Promise<Set<string>>;
  fetcher?: Fetcher;
}

/** New mail in the inbox and sent folder since the cursor, newest folders first. */
export async function syncMailApi(provider: MailOAuthProvider, token: string, { cursor, known, fetcher = fetch }: ApiSyncOptions = {}): Promise<{ messages: SyncedMessage[]; cursor: number | undefined }> {
  const listed = provider === 'gmail' ? await listGmail(token, cursor, fetcher) : await listOutlook(token, cursor, fetcher);
  const keyOf = (item: Listed) => item.messageId ?? providerMessageId(provider, item.id);
  const skip = known ? await known(listed.map(keyOf)) : new Set<string>();
  const messages: SyncedMessage[] = [];
  for (const item of listed) {
    if (skip.has(keyOf(item))) continue;
    const fallback = providerMessageId(provider, item.id);
    messages.push(await toSyncedMessage(await rawMessage(provider, token, item.id, fetcher), item.mailbox, fallback));
  }
  const newest = messages.reduce((max, message) => Math.max(max, Math.floor(Date.parse(message.sentAt) / 1000) || 0), cursor ?? 0);
  return { messages, cursor: newest || cursor };
}

/** Used only when a message has no Message-ID header. */
export function providerMessageId(provider: MailOAuthProvider, id: string): string {
  return `${provider}-${id}`;
}

// ---------- send ----------

/** Builds the same plain-text message as SMTP sending and sends it through the provider's API. */
export async function sendMailApi(provider: MailOAuthProvider, token: string, from: string, mail: OutgoingMail, messageId?: string, fetcher: Fetcher = fetch): Promise<SyncedMessage> {
  const composer = new MailComposer({
    ...(messageId ? { messageId } : {}),
    from, to: toWithName(mail),
    ...(mail.cc?.length ? { cc: mail.cc } : {}),
    subject: mail.subject, text: mail.text,
    ...(mail.inReplyTo ? { inReplyTo: mail.inReplyTo, references: [mail.inReplyTo] } : {}),
  }).compile();
  const raw = await composer.build();
  const headers = { authorization: `Bearer ${token}` };
  if (provider === 'gmail') {
    await call(fetcher, provider, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ raw: raw.toString('base64url') }) });
  } else {
    // Graph sends MIME given as base64 text, and saves it to Sent Items.
    await call(fetcher, provider, 'https://graph.microsoft.com/v1.0/me/sendMail', { method: 'POST', headers: { ...headers, 'content-type': 'text/plain' }, body: raw.toString('base64') }, 'text');
  }
  return {
    sourceMessageId: composer.messageId(), mailbox: 'Sent', subject: mail.subject, from,
    to: [...toWithName(mail).map((to) => (typeof to === 'string' ? to : `${to.name} <${to.address}>`)), ...(mail.cc ?? [])],
    sentAt: new Date().toISOString(), text: mail.text, inReplyTo: mail.inReplyTo,
  };
}

export { parseState };

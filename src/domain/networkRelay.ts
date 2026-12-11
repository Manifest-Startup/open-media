/**
 * Agents reach the networks a person connected on their own device (ADR 0048). Pure rules shared by
 * the Worker (which queues actions for agents) and the app (which runs them with the keys on the
 * device). Nothing here signs anything: keys never leave the person's device.
 */
import { crossPostNetworks, DestinationId } from './crossPosting';
import { NetworkId, networks } from './networkPosts';
import { InteractionTarget } from './postInteractions';
import { settingForSection, settingIndex } from './settings';

export type NetworkActionKind = 'cross_post' | 'interact' | 'undo' | 'remove_copies' | 'disconnect';
export type NetworkActionStatus = 'pending' | 'running' | 'done' | 'failed' | 'cancelled';
export type NetworkInteractionKind = 'like' | 'reshare' | 'comment';

/** What each kind of action carries. The app re-checks every payload before it signs anything. */
export type NetworkActionPayload =
  /** `clientId` is the Open Media post's client id, which the app keys each network's copy by. */
  | { kind: 'cross_post'; postId: string; clientId: string; text: string }
  | { kind: 'interact'; postId: string; target: InteractionTarget; interaction: NetworkInteractionKind; text?: string }
  | { kind: 'undo'; postId: string; target: InteractionTarget; interaction: 'like' | 'reshare' }
  /** Deletes this post's copies on networks that allow it; `network` is 'all'. */
  | { kind: 'remove_copies'; postId: string }
  | { kind: 'disconnect' };

export interface NetworkActionRow {
  id: string;
  kind: NetworkActionKind;
  network: string;
  payload: Record<string, unknown>;
  status: NetworkActionStatus;
  created_at: string;
}

/** Pending actions older than this are not run: the person may no longer want them. */
export const relayActionLifetimeMs = 7 * 24 * 60 * 60 * 1000;
/** How long a device may hold an action as running before another device may take it again. */
export const relayClaimTimeoutMs = 10 * 60 * 1000;

export function isRelayActionExpired(createdAt: string, now = Date.now()): boolean {
  const at = Date.parse(createdAt);
  return !Number.isFinite(at) || now - at > relayActionLifetimeMs;
}

export function isDestination(value: unknown): value is DestinationId {
  return typeof value === 'string' && (crossPostNetworks as string[]).includes(value);
}

export function isReadableNetwork(value: unknown): value is NetworkId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(networks, value);
}

const text = (value: unknown, max: number) => typeof value === 'string' && value.length > 0 && value.length <= max;

/**
 * Checks a post's identity on its network (the `target` a feed post's `interactionTarget` carries),
 * so a queued like or reply can only ever name a well-formed post. Returns a clean copy.
 */
export function parseInteractionTarget(value: unknown): InteractionTarget | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const item = value as Record<string, unknown>;
  switch (item.network) {
    case 'farcaster': return Number.isSafeInteger(item.fid) && (item.fid as number) > 0 && typeof item.hash === 'string' && /^0x[0-9a-f]{40}$/i.test(item.hash) ? { network: 'farcaster', fid: item.fid as number, hash: item.hash } : undefined;
    case 'lens': return text(item.postId, 200) ? { network: 'lens', postId: item.postId as string } : undefined;
    case 'hive': return text(item.author, 16) && text(item.permlink, 256) ? { network: 'hive', author: item.author as string, permlink: item.permlink as string } : undefined;
    case 'deso': return typeof item.postHash === 'string' && /^[0-9a-f]{64}$/i.test(item.postHash) ? { network: 'deso', postHash: item.postHash } : undefined;
    case 'bluesky': return typeof item.uri === 'string' && item.uri.startsWith('at://') && item.uri.length <= 500 && text(item.cid, 200) ? { network: 'bluesky', uri: item.uri, cid: item.cid as string } : undefined;
    case 'mastodon': return typeof item.uri === 'string' && item.uri.startsWith('https://') && item.uri.length <= 500 ? { network: 'mastodon', uri: item.uri } : undefined;
    case 'nostr': return typeof item.id === 'string' && /^[0-9a-f]{64}$/i.test(item.id) && typeof item.pubkey === 'string' && /^[0-9a-f]{64}$/i.test(item.pubkey) ? { network: 'nostr', id: item.id, pubkey: item.pubkey } : undefined;
    default: return undefined;
  }
}

/** Reads a queued action back into a typed payload, or explains why it can't run. */
export function parseNetworkAction(row: Pick<NetworkActionRow, 'kind' | 'network' | 'payload'>): { ok: true; payload: NetworkActionPayload } | { ok: false; reason: string } {
  const payload = row.payload ?? {};
  if (row.kind === 'remove_copies') {
    return row.network === 'all' && typeof payload.postId === 'string' && /^[0-9a-f-]{36}$/i.test(payload.postId) ? { ok: true, payload: { kind: 'remove_copies', postId: payload.postId } } : { ok: false, reason: 'The action names no post.' };
  }
  if (!isDestination(row.network)) return { ok: false, reason: 'Unknown network.' };
  if (row.kind === 'disconnect') return { ok: true, payload: { kind: 'disconnect' } };
  const postId = payload.postId;
  if (typeof postId !== 'string' || !text(postId, 200)) return { ok: false, reason: 'The action names no post.' };
  if (row.kind === 'cross_post') {
    if (typeof payload.clientId !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.clientId)) return { ok: false, reason: 'The action names no post.' };
    return text(payload.text, 20000) ? { ok: true, payload: { kind: 'cross_post', postId, clientId: payload.clientId, text: payload.text as string } } : { ok: false, reason: 'The post has no text.' };
  }
  const target = parseInteractionTarget(payload.target);
  if (!target || target.network !== row.network) return { ok: false, reason: 'The post on that network couldn’t be identified.' };
  if (row.kind === 'undo') {
    return payload.interaction === 'like' || payload.interaction === 'reshare' ? { ok: true, payload: { kind: 'undo', postId, target, interaction: payload.interaction } } : { ok: false, reason: 'Only likes and reshares can be taken back.' };
  }
  if (row.kind === 'interact') {
    const interaction = payload.interaction;
    if (interaction === 'like' || interaction === 'reshare') return { ok: true, payload: { kind: 'interact', postId, target, interaction } };
    if (interaction === 'comment' && text(payload.text, 5000)) return { ok: true, payload: { kind: 'interact', postId, target, interaction, text: payload.text as string } };
    return { ok: false, reason: 'A comment needs its text.' };
  }
  return { ok: false, reason: 'Unknown action.' };
}

// ─── Hand-off links ────────────────────────────────────────────────────────────────────────────

/** Every place in the app an agent can send the person to, by its settings-index id. */
export const handOffSettings: string[] = settingIndex.map((entry) => entry.id);

export interface HandOff {
  /** Opens the step in the web app (any browser). */
  url: string;
  /** Opens the same step in the installed phone app. */
  appUrl: string;
  /** Where it is, in the app's own words (Settings → Cross-posting). */
  where: string;
}

/**
 * A link that opens one setting where it lives, optionally starting a step there (`connect` starts
 * connecting a network). The web app reads `/settings/<id>`; the phone app reads `openmedia://settings/<id>`.
 */
export function handOffLink(appOrigin: string, setting: string, options: { connect?: DestinationId } = {}): HandOff | undefined {
  const entry = settingForSection(setting);
  if (!entry) return undefined;
  const query = options.connect ? `?connect=${encodeURIComponent(options.connect)}` : '';
  const origin = appOrigin.replace(/\/+$/, '');
  return { url: `${origin}/settings/${entry.id}${query}`, appUrl: `openmedia://settings/${entry.id}${query}`, where: entry.path.join(' → ') };
}

/** Reads a hand-off link the app was opened with: `/settings/<id>` (web) or `openmedia://settings/<id>`. */
export function readHandOff(link: string): { setting: string; connect?: DestinationId } | undefined {
  let parsed: URL;
  try { parsed = new URL(link, 'https://openmedia.site'); } catch { return undefined; }
  const path = parsed.protocol === 'openmedia:' ? `/${parsed.host}${parsed.pathname}` : parsed.pathname;
  const match = /^\/settings\/([a-z0-9-]{1,40})\/?$/.exec(path);
  if (!match) return undefined;
  const entry = settingForSection(match[1] === 'security' ? 'password' : match[1]);
  if (!entry) return undefined;
  const connect = parsed.searchParams.get('connect');
  return { setting: entry.id, ...(isDestination(connect) ? { connect } : {}) };
}

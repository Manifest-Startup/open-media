/**
 * The person's own device is where their network keys live, so it is where agents' network actions
 * run (ADR 0048). This module tells Open Media which networks are connected (never a key) and runs
 * the actions agents queued: cross-posts, likes, reshares, replies, undos, copy deletions and
 * disconnects, each signed here with the key this device holds.
 */
import { currentUserId, getSupabaseClient } from '../auth/supabase';
import { crossPostNetworks, DestinationId } from '../domain/crossPosting';
import { isRelayActionExpired, NetworkActionRow, parseNetworkAction, relayClaimTimeoutMs } from '../domain/networkRelay';

interface ConnectedAccount { handle: string; profileURL?: string }

function client() {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Open Media is not connected to its backend.');
  return supabase;
}

/**
 * Records that this device connected a network, as which account. Keys are never sent. A new row
 * starts with this device's own posting default; an existing one keeps the saved choice.
 */
export async function reportNetworkConnection(network: DestinationId, account: ConnectedAccount, postsByDefault: boolean): Promise<void> {
  const owner = await currentUserId();
  if (!owner) return;
  const profileUrl = account.profileURL && /^https:\/\//.test(account.profileURL) && account.profileURL.length <= 500 ? account.profileURL : null;
  const row = { owner_id: owner, network, handle: account.handle.slice(0, 200) || network, profile_url: profileUrl, updated_at: new Date().toISOString() };
  await client().from('network_connections').upsert({ ...row, posts_by_default: postsByDefault }, { onConflict: 'owner_id,network', ignoreDuplicates: true });
  await client().from('network_connections').update(row).eq('owner_id', owner).eq('network', network);
}

/** Records that the person disconnected a network. */
export async function forgetNetworkConnection(network: DestinationId): Promise<void> {
  const owner = await currentUserId();
  if (!owner) return;
  await client().from('network_connections').delete().eq('owner_id', owner).eq('network', network);
}

/** Records whether new posts go to a network by default, so agents see the same choice. */
export async function reportPostsByDefault(network: DestinationId, postsByDefault: boolean): Promise<void> {
  const owner = await currentUserId();
  if (!owner) return;
  await client().from('network_connections').update({ posts_by_default: postsByDefault, updated_at: new Date().toISOString() }).eq('owner_id', owner).eq('network', network);
}

/** The posting defaults saved with the account (an agent may have changed them). */
export async function loadPostingDefaults(): Promise<Partial<Record<DestinationId, boolean>>> {
  const owner = await currentUserId();
  if (!owner) return {};
  const { data, error } = await client().from('network_connections').select('network, posts_by_default').eq('owner_id', owner);
  if (error || !data) return {};
  return Object.fromEntries((data as { network: DestinationId; posts_by_default: boolean }[]).map((row) => [row.network, row.posts_by_default]));
}

let running: Promise<DestinationId[]> | undefined;

/**
 * Runs the network actions agents queued for this person, oldest first. An action for a network
 * this device hasn't connected stays pending for the device that has. Returns the networks whose
 * connection changed (a disconnect), so the screens can refresh. Never runs twice at once.
 */
export function runNetworkActions(): Promise<DestinationId[]> {
  running ??= runOnce().finally(() => { running = undefined; });
  return running;
}

type Publishing = typeof import('./crossPostService');
type Interactions = typeof import('./interactionService');
type ParsedAction = Extract<ReturnType<typeof parseNetworkAction>, { ok: true }>['payload'];
interface RelayContext { row: NetworkActionRow; publishing: Publishing; interactions: Interactions; changed: DestinationId[] }
/** What a handler reports: a result for `done`, or the reason it failed. */
type Outcome = { status: 'done'; result: unknown } | { status: 'failed'; reason: string };

/**
 * One handler per kind of action (open for new kinds, closed for change: the runner never needs
 * editing). Each signs with the key on this device through the same code the app's own buttons use.
 */
const handlers: { [K in ParsedAction['kind']]: (action: Extract<ParsedAction, { kind: K }>, context: RelayContext) => Promise<Outcome> } = {
  async cross_post(action, { row, publishing }) {
    const [outcome] = await publishing.crossPost(action.text, [row.network as DestinationId], action.clientId);
    if (outcome?.status !== 'published') return { status: 'failed', reason: outcome?.message ?? 'The network didn’t accept the post.' };
    await publishing.rememberPublishedPost(action.postId, action.clientId);
    return { status: 'done', result: { url: outcome.url ?? null, externalId: outcome.externalId ?? null, note: outcome.message ?? null } };
  },
  async interact(action, { row, interactions }) {
    const copy = await interactions.interactOnNetwork(action.postId, action.target, action.interaction === 'comment' ? { kind: 'comment', text: action.text ?? '', idempotencyKey: row.id } : { kind: action.interaction });
    return { status: 'done', result: copy ? { url: copy.url ?? null, externalId: copy.externalId } : { done: action.interaction } };
  },
  async undo(action, { interactions }) {
    await interactions.undoOnNetwork(action.postId, action.target, action.interaction);
    return { status: 'done', result: { undone: action.interaction } };
  },
  async remove_copies(action, { publishing }) {
    return { status: 'done', result: { notDeleted: await publishing.removeCrossPostCopies(action.postId) } };
  },
  async disconnect(_action, { row, publishing, changed }) {
    const network = row.network as DestinationId;
    await (await publishing.publishingConnector(network)).disconnect();
    await forgetNetworkConnection(network);
    changed.push(network);
    return { status: 'done', result: { disconnected: network } };
  },
};

/** Actions that publish something; re-running one after a device stopped mid-way could post twice. */
const publishes = new Set<ParsedAction['kind']>(['cross_post', 'interact']);

async function runOnce(): Promise<DestinationId[]> {
  const owner = await currentUserId();
  const supabase = getSupabaseClient();
  if (!owner || !supabase) return [];

  // The publishing code loads only when signed in; only this device's networks are asked for, so
  // actions waiting for another device never crowd out the ones this device can run.
  const [publishing, interactions] = await Promise.all([import('./crossPostService'), import('./interactionService')]);
  const held = (await Promise.all(crossPostNetworks.map(async (network) => ((await (await publishing.publishingConnector(network)).account().catch(() => undefined)) ? network : undefined)))).filter((network): network is DestinationId => Boolean(network));
  const stale = new Date(Date.now() - relayClaimTimeoutMs).toISOString();
  const { data, error } = await supabase.from('network_actions')
    .select('id, kind, network, payload, status, created_at, updated_at')
    .eq('owner_id', owner)
    .in('network', [...held, 'all'])
    .or(`status.eq.pending,and(status.eq.running,updated_at.lt.${stale})`)
    .order('created_at', { ascending: true })
    .limit(20);
  if (error || !data?.length) return [];

  const changed: DestinationId[] = [];
  const settle = (row: { id: string; status: string; updated_at: string }, update: Record<string, unknown>) =>
    supabase.from('network_actions').update({ ...update, updated_at: new Date().toISOString() }).eq('id', row.id).eq('status', row.status).eq('updated_at', row.updated_at).select('id, updated_at');

  for (const row of data as (NetworkActionRow & { updated_at: string })[]) {
    const parsed = parseNetworkAction(row);
    const failure = isRelayActionExpired(row.created_at) ? 'Expired: Open Media wasn’t opened on a device with this network within 7 days.'
      : !parsed.ok ? parsed.reason
      // A device stopped part-way through: it may already be on the network, so never send it twice.
      : row.status === 'running' && publishes.has(parsed.payload.kind) ? 'Stopped part-way through: it may already be on the network. Check there before asking again.'
      : undefined;
    if (failure || !parsed.ok) { await settle(row, { status: 'failed', error: failure }); continue; }

    // Claim it, so another device signed in to the same account doesn't run it too.
    const claim = await settle(row, { status: 'running' });
    const claimed = claim.data?.[0] as { id: string; updated_at: string } | undefined;
    if (claim.error || !claimed) continue;
    const run = handlers[parsed.payload.kind] as (action: ParsedAction, context: RelayContext) => Promise<Outcome>;
    const outcome = await run(parsed.payload, { row, publishing, interactions, changed })
      .catch((cause): Outcome => ({ status: 'failed', reason: cause instanceof Error ? cause.message : 'It didn’t work. Try again.' }));
    // Only the claim this device holds can record the outcome.
    await settle({ ...claimed, status: 'running' }, outcome.status === 'done' ? { status: 'done', result: outcome.result ?? null, error: null } : { status: 'failed', result: null, error: outcome.reason.slice(0, 500) });
  }
  return changed;
}

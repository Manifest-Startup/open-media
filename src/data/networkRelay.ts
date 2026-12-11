/**
 * The person's own device is where their network keys live, so it is where agents' network actions
 * run (ADR 0048). This module tells Open Media which networks are connected (never a key) and runs
 * the actions agents queued: cross-posts, likes, reshares, replies, undos, copy deletions and
 * disconnects, each signed here with the key this device holds.
 */
import { currentUserId, getSupabaseClient } from '../auth/supabase';
import { DestinationId } from '../domain/crossPosting';
import { isRelayActionExpired, NetworkActionRow, parseNetworkAction, relayClaimTimeoutMs } from '../domain/networkRelay';

interface ConnectedAccount { handle: string; profileURL?: string }

function client() {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Open Media is not connected to its backend.');
  return supabase;
}

/** Records that this device connected a network, as which account. Keys are never sent. */
export async function reportNetworkConnection(network: DestinationId, account: ConnectedAccount): Promise<void> {
  const owner = await currentUserId();
  if (!owner) return;
  const profileUrl = account.profileURL && /^https:\/\//.test(account.profileURL) && account.profileURL.length <= 500 ? account.profileURL : null;
  await client().from('network_connections').upsert({ owner_id: owner, network, handle: account.handle.slice(0, 200) || network, profile_url: profileUrl, updated_at: new Date().toISOString() }, { onConflict: 'owner_id,network' });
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

async function runOnce(): Promise<DestinationId[]> {
  const owner = await currentUserId();
  const supabase = getSupabaseClient();
  if (!owner || !supabase) return [];
  const stale = new Date(Date.now() - relayClaimTimeoutMs).toISOString();
  const { data, error } = await supabase.from('network_actions')
    .select('id, kind, network, payload, status, created_at, updated_at')
    .eq('owner_id', owner)
    .or(`status.eq.pending,and(status.eq.running,updated_at.lt.${stale})`)
    .order('created_at', { ascending: true })
    .limit(20);
  if (error || !data?.length) return [];

  // The publishing code loads only when there is something to sign.
  const [{ publishingConnector, crossPost, rememberPublishedPost, removeCrossPostCopies }, { interactOnNetwork, undoOnNetwork }] = await Promise.all([import('./crossPostService'), import('./interactionService')]);
  const changed: DestinationId[] = [];
  const finish = (id: string, status: 'done' | 'failed', result: unknown, message?: string) =>
    supabase.from('network_actions').update({ status, result: result ?? null, error: message ? message.slice(0, 500) : null, updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'running');

  for (const row of data as (NetworkActionRow & { updated_at: string })[]) {
    if (isRelayActionExpired(row.created_at)) {
      await supabase.from('network_actions').update({ status: 'failed', error: 'Expired: Open Media wasn’t opened on a device with this network within 7 days.', updated_at: new Date().toISOString() }).eq('id', row.id).eq('status', row.status);
      continue;
    }
    const parsed = parseNetworkAction(row);
    if (!parsed.ok) {
      await supabase.from('network_actions').update({ status: 'failed', error: parsed.reason, updated_at: new Date().toISOString() }).eq('id', row.id).eq('status', row.status);
      continue;
    }
    const action = parsed.payload;
    // Only the device holding this network's key can run it.
    if (action.kind !== 'remove_copies') {
      const connector = await publishingConnector(row.network as DestinationId);
      if (!(await connector.account().catch(() => undefined))) continue;
    }
    // Claim it, so another device signed in to the same account doesn't run it too.
    const claim = await supabase.from('network_actions').update({ status: 'running', updated_at: new Date().toISOString() }).eq('id', row.id).eq('status', row.status).eq('updated_at', row.updated_at).select('id');
    if (claim.error || !claim.data?.length) continue;
    try {
      if (action.kind === 'cross_post') {
        const network = row.network as DestinationId;
        const [outcome] = await crossPost(action.text, [network], action.clientId);
        if (outcome?.status === 'published') {
          await rememberPublishedPost(action.postId, action.clientId);
          await finish(row.id, 'done', { url: outcome.url ?? null, externalId: outcome.externalId ?? null, note: outcome.message ?? null });
        } else await finish(row.id, 'failed', null, outcome?.message ?? 'The network didn’t accept the post.');
      } else if (action.kind === 'interact') {
        const copy = await interactOnNetwork(action.postId, action.target, action.interaction === 'comment' ? { kind: 'comment', text: action.text ?? '', idempotencyKey: row.id } : { kind: action.interaction });
        await finish(row.id, 'done', copy ? { url: copy.url ?? null, externalId: copy.externalId } : { done: action.interaction });
      } else if (action.kind === 'undo') {
        await undoOnNetwork(action.postId, action.target, action.interaction);
        await finish(row.id, 'done', { undone: action.interaction });
      } else if (action.kind === 'remove_copies') {
        const notDeleted = await removeCrossPostCopies(action.postId);
        await finish(row.id, 'done', { notDeleted });
      } else {
        const network = row.network as DestinationId;
        await (await publishingConnector(network)).disconnect();
        await forgetNetworkConnection(network);
        changed.push(network);
        await finish(row.id, 'done', { disconnected: network });
      }
    } catch (failure) {
      await finish(row.id, 'failed', null, failure instanceof Error ? failure.message : 'It didn’t work. Try again.');
    }
  }
  return changed;
}

import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { ApprovalPrompt, NetworkAccount, PublishAvailability, PublishingError, TextRequest } from '../connectors/publishing/types';
import { loadCrossPostPreferences, publishingConnector, saveCrossPostPreferences } from '../data/crossPostService';
import { CrossPostPreferences, crossPostNetworks, defaultCrossPostPreferences, defaultDestinations, DestinationId } from '../domain/crossPosting';
import { whenIdle } from './lazyComponent';

export interface CrossPostNetworkState {
  network: DestinationId;
  availability: PublishAvailability;
  account?: NetworkAccount;
  busy: boolean;
  error: string;
  /** An approval step to finish outside Open Media (for example a QR code for Farcaster). */
  approval?: ApprovalPrompt;
  /** A short value the connector is waiting for (for example a Hive username). */
  textRequest?: TextRequest;
  /** How to revoke Open Media's access on the network itself. */
  revokeHint?: string;
}

interface Snapshot { loaded: boolean; preferences: CrossPostPreferences; networks: CrossPostNetworkState[] }

// One shared store, so the composer and Settings always agree on what is connected.
let snapshot: Snapshot = {
  loaded: false,
  preferences: defaultCrossPostPreferences,
  networks: crossPostNetworks.map((network) => ({ network, availability: { available: true }, busy: false, error: '' })),
};
const listeners = new Set<() => void>();
let loading: Promise<void> | undefined;
const pendingConnections = new Map<DestinationId, AbortController>();
const pendingText = new Map<DestinationId, { resolve: (value: string) => void; reject: (reason: Error) => void }>();

// The account's record of connected networks, which agents read (ADR 0048). Loaded only when used.
const relay = () => import('../data/networkRelay');
const quietly = (work: Promise<unknown>) => { work.catch(() => undefined); };

function update(change: (current: Snapshot) => Snapshot) {
  snapshot = change(snapshot);
  listeners.forEach((listener) => listener());
}

function updateNetwork(network: DestinationId, change: Partial<CrossPostNetworkState>) {
  update((current) => ({ ...current, networks: current.networks.map((item) => item.network === network ? { ...item, ...change } : item) }));
}

function load() {
  loading ??= (async () => {
    const preferences = await loadCrossPostPreferences();
    const networks = await Promise.all(crossPostNetworks.map(async (network): Promise<CrossPostNetworkState> => {
      const connector = await publishingConnector(network);
      const availability = await connector.availability().catch((): PublishAvailability => ({ available: false, setup: 'owner', reason: 'Not available right now.' }));
      const account = availability.available ? await connector.account().catch(() => undefined) : undefined;
      return { network, availability, account, busy: false, error: '', revokeHint: connector.revokeHint };
    }));
    update(() => ({ loaded: true, preferences, networks }));
    quietly(syncWithAccount(networks));
  })();
  return loading;
}

/**
 * Tells the account which networks this device connected (never a key), and takes the posting
 * defaults saved with the account, which an agent may have changed (ADR 0048).
 */
async function syncWithAccount(networks: CrossPostNetworkState[]) {
  const { reportNetworkConnection, loadPostingDefaults } = await relay();
  await Promise.all(networks.filter((item) => item.account).map((item) => reportNetworkConnection(item.network, item.account!, !snapshot.preferences.excludedByDefault.includes(item.network))));
  const saved = await loadPostingDefaults();
  const excluded = new Set(snapshot.preferences.excludedByDefault);
  for (const item of networks) {
    const included = item.account ? saved[item.network] : undefined;
    if (included === true) excluded.delete(item.network); else if (included === false) excluded.add(item.network);
  }
  const preferences = { excludedByDefault: crossPostNetworks.filter((item) => excluded.has(item)) };
  if (JSON.stringify(preferences) === JSON.stringify(snapshot.preferences)) return;
  update((current) => ({ ...current, preferences }));
  await saveCrossPostPreferences(preferences);
}

/** Checks every network again, for example after the person's app ran a disconnect an agent asked for. */
export function refreshCrossPosting(): Promise<void> {
  loading = undefined;
  return load();
}

/**
 * Starts connecting a network, wherever it was asked for: the Connect button, or a link an agent
 * handed the person (openmedia.site/settings/cross-posting?connect=farcaster).
 */
export async function connectNetwork(network: DestinationId): Promise<void> {
  await load();
  pendingConnections.get(network)?.abort();
  const controller = new AbortController();
  pendingConnections.set(network, controller);
  updateNetwork(network, { busy: true, error: '', approval: undefined });
  try {
    const requestText = (request: TextRequest) => new Promise<string>((resolve, reject) => {
      pendingText.set(network, { resolve, reject });
      updateNetwork(network, { textRequest: request });
      controller.signal.addEventListener('abort', () => reject(new PublishingError('Connecting was cancelled.')), { once: true });
    }).finally(() => { pendingText.delete(network); updateNetwork(network, { textRequest: undefined }); });
    const account = await (await publishingConnector(network)).connect({ signal: controller.signal, showApproval: (approval) => updateNetwork(network, { approval }), requestText });
    updateNetwork(network, { account, busy: false, approval: undefined });
    quietly(relay().then(({ reportNetworkConnection }) => reportNetworkConnection(network, account, !snapshot.preferences.excludedByDefault.includes(network))));
  } catch (error) {
    updateNetwork(network, { busy: false, approval: undefined, error: controller.signal.aborted ? '' : error instanceof Error ? error.message : 'Connecting didn’t finish. Try again.' });
  } finally {
    if (pendingConnections.get(network) === controller) pendingConnections.delete(network);
  }
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

// The handles of connected networks, recomputed only when the networks change, so each Feed card
// re-renders when a connection changes rather than on every busy flag or approval prompt.
let handlesFrom: CrossPostNetworkState[] | undefined;
let handles: Partial<Record<DestinationId, string>> = {};
const connectedHandles = () => {
  if (handlesFrom !== snapshot.networks) {
    const next = Object.fromEntries(snapshot.networks.filter((item) => item.account).map((item) => [item.network, item.account!.handle])) as Partial<Record<DestinationId, string>>;
    if (JSON.stringify(next) !== JSON.stringify(handles)) handles = next;
    handlesFrom = snapshot.networks;
  }
  return handles;
};

/**
 * What a Feed card needs: which networks you're connected to, by handle. Checking every network's
 * connection loads the publishing code and asks each network, so a card waits for the app to be
 * idle instead of doing it while the Feed first draws (the composer and Settings load it at once).
 */
export function useConnectedHandles(): Partial<Record<DestinationId, string>> {
  const value = useSyncExternalStore(subscribe, connectedHandles, connectedHandles);
  useEffect(() => (snapshot.loaded ? undefined : whenIdle(() => { load(); })), []);
  return value;
}

/** `eager: false` (a closed composer) waits for the app to be idle before checking networks. */
export function useCrossPosting(eager = true) {
  const state = useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
  useEffect(() => {
    if (eager) { load(); return undefined; }
    return snapshot.loaded ? undefined : whenIdle(() => { load(); });
  }, [eager]);

  const connect = useCallback((network: DestinationId) => connectNetwork(network), []);

  /** Loads what a network's Connect button needs before it is tapped (see PublishingConnector.prepareConnect). */
  const prepareConnect = useCallback((network: DestinationId) => {
    publishingConnector(network).then((connector) => connector.prepareConnect?.()).catch(() => undefined);
  }, []);
  const cancelConnect = useCallback((network: DestinationId) => { pendingConnections.get(network)?.abort(); }, []);
  const submitText = useCallback((network: DestinationId, value: string) => { pendingText.get(network)?.resolve(value); }, []);

  const disconnect = useCallback(async (network: DestinationId) => {
    updateNetwork(network, { busy: true, error: '' });
    try {
      await (await publishingConnector(network)).disconnect();
      updateNetwork(network, { account: undefined, busy: false });
      quietly(relay().then(({ forgetNetworkConnection }) => forgetNetworkConnection(network)));
    } catch (error) {
      updateNetwork(network, { busy: false, error: error instanceof Error ? error.message : 'Disconnecting failed. Try again.' });
    }
  }, []);

  const setIncludedByDefault = useCallback(async (network: DestinationId, included: boolean) => {
    const excluded = new Set(snapshot.preferences.excludedByDefault);
    if (included) excluded.delete(network); else excluded.add(network);
    const preferences = { excludedByDefault: crossPostNetworks.filter((item) => excluded.has(item)) };
    update((current) => ({ ...current, preferences }));
    await saveCrossPostPreferences(preferences);
    quietly(relay().then(({ reportPostsByDefault }) => reportPostsByDefault(network, included)));
  }, []);

  const connected = state.networks.filter((item) => item.account).map((item) => item.network);
  return {
    loaded: state.loaded,
    networks: state.networks,
    preferences: state.preferences,
    connected,
    defaults: defaultDestinations(connected, state.preferences),
    connect,
    prepareConnect,
    cancelConnect,
    submitText,
    disconnect,
    setIncludedByDefault,
  };
}

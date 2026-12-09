import { sha256 } from '@noble/hashes/sha256';
import { getRandomValues } from 'expo-crypto';
import { Platform } from 'react-native';

import { networkSecretStorage } from '../../auth/networkSecretStorage';
import { currentUserId, getAPIAccessToken } from '../../auth/supabase';
import { destinationNames, OAuthNetworkId } from '../../domain/crossPosting';
import { runOAuthWindow } from './oauthWindow';
import { NetworkAccount, PublishAvailability, PublishingConnector, PublishingError } from './types';

/**
 * X, Threads, LinkedIn, Instagram and Facebook Pages through their official OAuth APIs (ADR 0033).
 * Open Media's server holds only its own app secret and passes requests through; the person's
 * token is kept on this device, like every other network's key.
 */
interface StoredSession { token: string; refreshToken?: string; expiresAt?: number; accountId: string; handle: string; profileURL?: string; /** The Open Media user who connected it; no one else may use it. */ owner?: string }

const what: Record<OAuthNetworkId, string> = {
  x: 'Open Media can publish the posts you choose to X. It can’t read your DMs, like, follow or change your account. Disconnect any time in Settings → Cross-posting.',
  threads: 'Open Media can publish threads for you. It can’t read your messages or change your account.',
  linkedin: 'Open Media can share the posts you choose to your LinkedIn, publicly. LinkedIn gives Open Media your name and member ID, which stay on this device with the sign-in. Open Media can’t read your messages, connections or feed. Disconnect any time in Settings → Cross-posting.',
  instagram: 'Open Media can publish Reels to your professional account. It can’t read your DMs.',
  facebook: 'Open Media can post to a Facebook Page you manage (Facebook doesn’t allow apps to post to personal profiles).',
};

const revoke: Record<OAuthNetworkId, string> = {
  x: 'Disconnecting also revokes Open Media’s access on X. You can check under Settings → Security and account access → Apps and sessions.',
  threads: 'To revoke Open Media on Threads too, remove it under Settings → Account → Website permissions.',
  linkedin: 'To revoke Open Media on LinkedIn too, remove it under Settings → Data privacy → Permitted services.',
  instagram: 'To revoke Open Media on Instagram too, remove it under Settings → Website permissions → Apps and websites.',
  facebook: 'Disconnecting also removes Open Media’s permissions on Facebook. You can check under Settings → Business integrations.',
};

function apiURL() {
  return (process.env.EXPO_PUBLIC_OPEN_MEDIA_API_URL ?? '').replace(/\/$/, '');
}

let status: Promise<Partial<Record<OAuthNetworkId, boolean>>> | undefined;

function serverStatus() {
  status ??= fetch(`${apiURL()}/v1/social/status`).then((response) => response.json() as Promise<Partial<Record<OAuthNetworkId, boolean>>>).catch(() => { status = undefined; return {}; });
  return status;
}

async function server<T>(path: string, body: unknown): Promise<T> {
  const token = await getAPIAccessToken().catch(() => undefined);
  if (!token) throw new PublishingError('Sign in to Open Media first.');
  const response = await fetch(`${apiURL()}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
    .catch(() => { throw new PublishingError('The Open Media server isn’t reachable right now. Try again.'); });
  const result = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new PublishingError(typeof result.error === 'string' ? result.error : 'That didn’t work. Try again.');
  return result;
}

function base64url(bytes: Uint8Array) {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

export function oauthPublisher(id: OAuthNetworkId): PublishingConnector {
  const name = destinationNames[id];
  const storageKey = `open-media.network.${id}`;
  const load = async (): Promise<StoredSession | undefined> => {
    try {
      const stored = JSON.parse((await networkSecretStorage().getItem(storageKey)) ?? 'null') as StoredSession | null;
      if (!stored?.token || !stored.accountId) return undefined;
      // A connection belongs to the Open Media account that made it, never to whoever uses this device next.
      const owner = await currentUserId();
      if (!owner || stored.owner !== owner) { await networkSecretStorage().removeItem(storageKey); return undefined; }
      return stored;
    } catch { return undefined; }
  };
  const toAccount = (stored: StoredSession): NetworkAccount => ({ network: id, handle: stored.handle, profileURL: stored.profileURL });

  return {
    id,
    revokeHint: revoke[id],

    async availability(): Promise<PublishAvailability> {
      if (!apiURL()) return { available: false, setup: 'owner', reason: 'Needs the Open Media server.' };
      return (await serverStatus())[id] ? { available: true } : { available: false, setup: 'owner', reason: `Coming soon: Open Media’s ${name} app is waiting for ${name}’s approval.` };
    },

    async account() {
      const stored = await load();
      return stored ? toAccount(stored) : undefined;
    },

    async connect({ showApproval, requestText, signal }) {
      const state = `omc_${hex(getRandomValues(new Uint8Array(16)))}_${Platform.OS === 'web' ? 'w' : 'n'}`;
      const verifier = base64url(getRandomValues(new Uint8Array(32)));
      const { url } = await server<{ url: string }>(`/v1/social/${id}/authorize`, { state, challenge: base64url(sha256(new TextEncoder().encode(verifier))) });
      const redirect = await runOAuthWindow(url, state, { title: `Approve Open Media on ${name}`, message: what[id] }, { showApproval, signal });
      const code = redirect.searchParams.get('code');
      if (!code) throw new PublishingError(redirect.searchParams.get('error') === 'access_denied' ? `You chose not to connect ${name}.` : `${name} didn’t finish signing in. Try again.`);
      const owner = await currentUserId();
      if (!owner) throw new PublishingError('Sign in to Open Media first.');
      let result = await server<StoredSession | { choosePage: { userToken: string; pages: { id: string; name: string }[] } }>(`/v1/social/${id}/token`, { code, verifier });
      // Facebook: someone who manages several Pages picks the one to post to. Only that Page's token is kept.
      if ('choosePage' in result) {
        const { userToken, pages } = result.choosePage;
        const typed = (await requestText({ title: 'Which Facebook Page?', message: `Open Media will post to one Page. Type its number or name:\n${pages.map((page, index) => `${index + 1}. ${page.name}`).join('\n')}`, placeholder: '1' })).trim();
        const page = pages[Number(typed) - 1] ?? pages.find((item) => item.name.toLowerCase() === typed.toLowerCase());
        if (!page) throw new PublishingError('Choose one of your Pages by its number. Try connecting again.');
        result = await server<StoredSession>(`/v1/social/${id}/page`, { userToken, pageId: page.id });
      }
      const session = { ...(result as StoredSession), owner };
      await networkSecretStorage().setItem(storageKey, JSON.stringify(session));
      return toAccount(session);
    },

    async disconnect() {
      // Withdraw Open Media's access on the network too where it allows that (X, Facebook); best effort.
      const stored = await load();
      if (stored) {
        const { owner: _owner, ...session } = stored;
        await server(`/v1/social/${id}/revoke`, { session }).catch(() => undefined);
      }
      await networkSecretStorage().removeItem(storageKey);
    },

    async publish(content) {
      const stored = await load();
      if (!stored) throw new PublishingError(`Connect ${name} in Settings → Cross-posting.`);
      const { owner, ...session } = stored;
      const result = await server<{ externalId: string; url?: string; session?: StoredSession }>(`/v1/social/${id}/publish`, { session, post: { text: content.text, videoUrl: content.video?.url } });
      // X tokens are refreshed on the way; keep the new one.
      if (result.session && result.session.token !== stored.token) await networkSecretStorage().setItem(storageKey, JSON.stringify({ ...result.session, owner }));
      return { externalId: result.externalId, url: result.url };
    },

    async interact() {
      // Open Media doesn't read these networks' feeds, so there is nothing here to like or answer.
      throw new PublishingError(`Open ${name} to do that.`);
    },
  };
}

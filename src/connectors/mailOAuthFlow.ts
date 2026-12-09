import { sha256 } from '@noble/hashes/sha256';
import { getRandomValues } from 'expo-crypto';
import { Platform } from 'react-native';

import { ConnectedMailAccount, finishMailOAuth, MailOAuthProvider, startMailOAuth } from './mailApiConnector';
import { runOAuthWindow } from './publishing/oauthWindow';
import { ApprovalPrompt } from './publishing/types';

/**
 * Connects Gmail or Outlook by signing in with Google or Microsoft (ADR 0047): the same secure
 * window and PKCE as cross-posting. The PKCE verifier never leaves this device until the code
 * comes back; the server then keeps the encrypted refresh token and nothing here stores a secret.
 */
export const mailOAuthNames: Record<MailOAuthProvider, { provider: string; mailbox: string; what: string }> = {
  gmail: { provider: 'Google', mailbox: 'Gmail', what: 'Open Media can read your Gmail inbox and sent mail and send the emails you write. It can’t delete, move or label mail. Disconnect any time in Settings.' },
  outlook: { provider: 'Microsoft', mailbox: 'Outlook', what: 'Open Media can read your Outlook mail and send the emails you write. It can’t delete or move mail. Disconnect any time in Settings.' },
};

function base64url(bytes: Uint8Array) {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

export async function connectMailWithOAuth(
  provider: MailOAuthProvider,
  { loginHint, showApproval, signal }: { loginHint?: string; showApproval(prompt: ApprovalPrompt | undefined): void; signal: AbortSignal },
): Promise<ConnectedMailAccount> {
  const names = mailOAuthNames[provider];
  const state = `omc_${hex(getRandomValues(new Uint8Array(16)))}_${Platform.OS === 'web' ? 'w' : 'n'}`;
  const verifier = base64url(getRandomValues(new Uint8Array(32)));
  const challenge = base64url(sha256(new TextEncoder().encode(verifier)));
  const url = await startMailOAuth(provider, { state, challenge, ...(loginHint ? { loginHint } : {}) });
  const redirect = await runOAuthWindow(url, state, { title: `Connect ${names.mailbox}`, message: names.what }, { showApproval, signal });
  const code = redirect.searchParams.get('code');
  if (!code) throw new Error(redirect.searchParams.get('error') === 'access_denied' ? `You chose not to connect ${names.mailbox}.` : `${names.provider} didn’t finish signing in. Try again.`);
  return await finishMailOAuth(provider, { code, verifier });
}

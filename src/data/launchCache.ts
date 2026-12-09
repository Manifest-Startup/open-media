import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

/**
 * The last copy of what the app showed (your profile, the first page of the Feed, your chats),
 * kept on this device so the next launch draws at once and refreshes in the background, the way
 * Notes or Messages open. Nothing here is a source of truth: every entry is replaced by the
 * server's answer as soon as it arrives, and everything is erased on sign-out.
 *
 * Entries are versioned (a change of shape makes old copies unreadable, never wrong) and capped
 * in size, so a large inbox can't fill the device's storage.
 */
const prefix = 'open-media.launch.v1.';
/** Larger values are not kept: drawing from them would cost more than it saves. */
export const maxEntryBytes = 400_000;

const memory = new Map<string, unknown>();
const webStorage = (): Storage | undefined => {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

/**
 * The saved copy, read synchronously where the platform allows (the web's localStorage, or one
 * already read this session), so a screen's first render can use it without a loading state.
 */
export function peekLaunchCache<T>(key: string): T | undefined {
  if (memory.has(key)) return memory.get(key) as T;
  const storage = webStorage();
  if (!storage) return undefined;
  const value = parse<T>(storage.getItem(prefix + key));
  if (value !== undefined) memory.set(key, value);
  return value;
}

/** The saved copy, from wherever this platform keeps it. */
export async function readLaunchCache<T>(key: string): Promise<T | undefined> {
  const peeked = peekLaunchCache<T>(key);
  if (peeked !== undefined || webStorage()) return peeked;
  try {
    const value = parse<T>(await AsyncStorage.getItem(prefix + key));
    if (value !== undefined) memory.set(key, value);
    return value;
  } catch {
    return undefined;
  }
}

/** Saves the copy for next time; best effort, never throws. */
export function writeLaunchCache(key: string, value: unknown): void {
  memory.set(key, value);
  let text: string;
  try {
    text = JSON.stringify(value);
  } catch {
    return;
  }
  if (text.length > maxEntryBytes) return;
  const storage = webStorage();
  if (storage) {
    try { storage.setItem(prefix + key, text); } catch { /* full or blocked: the copy in memory still helps */ }
    return;
  }
  AsyncStorage.setItem(prefix + key, text).catch(() => undefined);
}

/** Erases every saved copy, on sign-out and account deletion. */
export async function clearLaunchCache(): Promise<void> {
  memory.clear();
  const storage = webStorage();
  if (storage) {
    for (const key of Object.keys(storage)) if (key.startsWith(prefix)) storage.removeItem(key);
    return;
  }
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(prefix));
    if (keys.length) await AsyncStorage.multiRemove(keys);
  } catch {
    // Nothing more can be done; the next sign-in overwrites the copies it uses.
  }
}

function parse<T>(text: string | null): T | undefined {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

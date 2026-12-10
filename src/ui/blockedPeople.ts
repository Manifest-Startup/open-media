import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import { setUserBlocked } from '../data/openMediaService';
import { HiddenPeople, nobodyHidden } from '../domain/blocking';

/**
 * Who the viewer blocked or hid, shared by every screen (App Store Review Guideline 1.2).
 *
 * Open Media accounts are blocked on the server (`setUserBlocked`), which also stops their posts,
 * comments and messages reaching the viewer; the IDs are kept here so Feed, Clips, comments and
 * profiles hide them the moment the viewer blocks. Authors on other networks can't be blocked on
 * Open Media's server, so hiding them is kept on this device by network and handle (`hiddenKey`,
 * bounded to `maxHidden`). Signed out, an Open Media author can be hidden the same way, by account ID.
 */

const storageKey = 'open-media.hidden-authors';
const maxHidden = 500;

let state: HiddenPeople = nobodyHidden;
let keysLoaded = false;
const listeners = new Set<() => void>();

const emit = (next: HiddenPeople) => { state = next; for (const listener of listeners) listener(); };

function loadKeys() {
  if (keysLoaded) return;
  keysLoaded = true;
  AsyncStorage.getItem(storageKey).then((value) => {
    const saved = value ? JSON.parse(value) as unknown : [];
    if (!Array.isArray(saved) || !saved.length) return;
    const keys = new Set([...state.keys, ...saved.filter((item): item is string => typeof item === 'string' && item.includes(':'))]);
    emit({ ...state, keys });
  }).catch(() => undefined);
}

const subscribe = (listener: () => void) => { loadKeys(); listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => state;

/** The people the viewer blocked or hid; re-renders when that changes. */
export function useHiddenPeople(): HiddenPeople {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Replaces the blocked account IDs with the server's list (after a load, or empty after sign-out). */
export function setBlockedIds(ids: readonly string[]) {
  if (ids.length === state.ids.size && ids.every((id) => state.ids.has(id))) return;
  emit({ ...state, ids: new Set(ids) });
}

/** Blocks or unblocks an Open Media account on the server, then hides or shows them everywhere at once. */
export async function blockPerson(personId: string, blocked: boolean): Promise<void> {
  await setUserBlocked(personId, blocked);
  const ids = new Set(state.ids);
  if (blocked) ids.add(personId); else ids.delete(personId);
  emit({ ...state, ids });
}

/** Hides or shows one identity (a `hiddenKey`) on this device. */
export function hideAuthor(key: string, hidden: boolean) {
  if (!key.includes(':')) return;
  const keys = new Set(state.keys);
  if (hidden) keys.add(key); else keys.delete(key);
  const kept = [...keys].slice(-maxHidden);
  emit({ ...state, keys: new Set(kept) });
  AsyncStorage.setItem(storageKey, JSON.stringify(kept)).catch(() => undefined);
}

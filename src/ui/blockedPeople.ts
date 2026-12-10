import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import { setUserBlocked } from '../data/openMediaService';
import { handleKey, HiddenPeople, nobodyHidden } from '../domain/blocking';

/**
 * Who the viewer blocked or hid, shared by every screen (App Store Review Guideline 1.2).
 *
 * Open Media accounts are blocked on the server (`setUserBlocked`), which also stops their posts,
 * comments and messages reaching the viewer; the IDs are kept here so Feed, Clips, comments and
 * profiles hide them the moment the viewer blocks. Authors on other networks can't be blocked on
 * Open Media's server, so hiding them is kept on this device (bounded to `maxHiddenHandles`).
 */

const storageKey = 'open-media.hidden-handles';
const maxHiddenHandles = 500;

let state: HiddenPeople = nobodyHidden;
let handlesLoaded = false;
const listeners = new Set<() => void>();

const emit = (next: HiddenPeople) => { state = next; for (const listener of listeners) listener(); };

function loadHandles() {
  if (handlesLoaded) return;
  handlesLoaded = true;
  AsyncStorage.getItem(storageKey).then((value) => {
    const saved = value ? JSON.parse(value) as unknown : [];
    if (!Array.isArray(saved) || !saved.length) return;
    const handles = new Set([...state.handles, ...saved.filter((item): item is string => typeof item === 'string').map(handleKey)]);
    emit({ ...state, handles });
  }).catch(() => undefined);
}

const subscribe = (listener: () => void) => { loadHandles(); listeners.add(listener); return () => { listeners.delete(listener); }; };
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

/** Hides or shows an author from another network on this device. */
export function hideHandle(handle: string, hidden: boolean) {
  const key = handleKey(handle);
  if (!key) return;
  const handles = new Set(state.handles);
  if (hidden) handles.add(key); else handles.delete(key);
  const kept = [...handles].slice(-maxHiddenHandles);
  emit({ ...state, handles: new Set(kept) });
  AsyncStorage.setItem(storageKey, JSON.stringify(kept)).catch(() => undefined);
}

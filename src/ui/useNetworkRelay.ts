import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { whenIdle } from './lazyComponent';
import { refreshCrossPosting } from './useCrossPosting';

/** How often the app checks for network actions agents queued, while it is in front. */
const checkEveryMs = 60_000;

/**
 * While Open Media is open and in front, runs the network actions agents queued for this person
 * (ADR 0048): this device holds the network keys, so it signs them. Stops in the background.
 */
export function useNetworkRelay(userId: string | undefined): void {
  useEffect(() => {
    if (!userId) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let busy = false;
    const visible = () => AppState.currentState === 'active' && (Platform.OS !== 'web' || typeof document === 'undefined' || document.visibilityState === 'visible');
    const check = async () => {
      timer = undefined;
      if (stopped || busy || !visible()) return;
      busy = true;
      try {
        const { runNetworkActions } = await import('../data/networkRelay');
        const changed = await runNetworkActions();
        if (changed.length) await refreshCrossPosting();
      } catch { /* Try again on the next check. */ } finally { busy = false; }
      if (!stopped && visible()) timer = setTimeout(() => { void check(); }, checkEveryMs);
    };
    const cancelIdle = whenIdle(() => { void check(); });
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !timer && !busy) void check();
      else if (state !== 'active' && timer) { clearTimeout(timer); timer = undefined; }
    });
    const onVisibility = () => { if (visible() && !timer && !busy) void check(); };
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      cancelIdle?.();
      if (timer) clearTimeout(timer);
      subscription.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [userId]);
}

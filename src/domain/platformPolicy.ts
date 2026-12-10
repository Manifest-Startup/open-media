/**
 * What each platform's app may offer (App Store Review Guidelines 3.1.1, 3.1.3 and 3.2.1).
 *
 * The iPhone app takes no payments and shows nothing for sale: no paid posts to unlock, no tips,
 * no buying listings, no payment, payout, wallet or store settings, and no prices. It also never
 * points people elsewhere to pay. The web and Android apps are unchanged. Pure: callers pass the
 * platform (`Platform.OS`), so this stays testable outside React Native.
 */

export type AppPlatform = 'ios' | 'android' | 'web' | 'windows' | 'macos' | (string & {});

/** False on iOS: every paid feature (payments, tips, paid posts, buying, selling, payouts, wallets, prices) is hidden there. */
export function paymentsEnabled(platform: AppPlatform): boolean {
  return platform !== 'ios';
}

/** The settings anchors and search entries that exist only where payments are enabled. */
export const paymentSettingIds: readonly string[] = ['payments', 'tips', 'store'];

/** Settings search entries a platform shows: payment settings are left out where payments are off. */
export function settingsForPlatform<T extends { id: string }>(entries: readonly T[], platform: AppPlatform): T[] {
  return paymentsEnabled(platform) ? [...entries] : entries.filter((entry) => !paymentSettingIds.includes(entry.id));
}

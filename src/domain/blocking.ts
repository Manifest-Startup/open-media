/**
 * Hiding people the viewer blocked (App Store Review Guideline 1.2). The server already leaves a
 * blocked Open Media account's posts and comments out; these helpers hide them on screen the
 * moment the viewer blocks, before the next load, and hide authors the viewer chose to hide on
 * this device.
 *
 * On-device hides are scoped to one identity: an Open Media account by its account ID, anyone
 * else by their network and handle. Hiding Farcaster `alice` never hides Open Media `@alice`.
 */

export interface HiddenPeople {
  /** Open Media account IDs the viewer blocked. */
  ids: ReadonlySet<string>;
  /** Identities hidden on this device, as `hiddenKey` writes them. */
  keys: ReadonlySet<string>;
}

export const nobodyHidden: HiddenPeople = { ids: new Set(), keys: new Set() };

/** Open Media's own content, as posts (`provenance.connectorId`) and comments name it. */
export const openMediaNetwork = 'open-media';

export const handleKey = (handle: string) => handle.trim().replace(/^@/, '').toLocaleLowerCase();

/** One identity's on-device key: `open-media:<account id>`, or `<network>:<handle>` for anyone else. */
export function hiddenKey(network: string, author: { id: string; handle: string }): string {
  return network === openMediaNetwork ? `${openMediaNetwork}:${author.id}` : `${network}:${handleKey(author.handle)}`;
}

/** True when content by this author, on this network, should not be shown to the viewer. */
export function isHiddenAuthor(network: string, author: { id: string; handle: string }, hidden: HiddenPeople): boolean {
  if (network === openMediaNetwork && hidden.ids.has(author.id)) return true;
  return hidden.keys.size > 0 && hidden.keys.has(hiddenKey(network, author));
}

/** The items whose author the viewer has not blocked or hidden. Returns the same array when nothing is hidden. */
export function withoutHidden<T extends { author: { id: string; handle: string } }>(items: readonly T[], hidden: HiddenPeople, networkOf: (item: T) => string): T[] {
  if (!hidden.ids.size && !hidden.keys.size) return items as T[];
  const kept = items.filter((item) => !isHiddenAuthor(networkOf(item), item.author, hidden));
  return kept.length === items.length ? items as T[] : kept;
}

/** A post's network, for `withoutHidden`. */
export const postNetwork = (post: { provenance: { connectorId: string } }) => post.provenance.connectorId;

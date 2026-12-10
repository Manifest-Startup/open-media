/**
 * Hiding people the viewer blocked (App Store Review Guideline 1.2). The server already leaves a
 * blocked Open Media account's posts and comments out; these helpers hide them on screen the
 * moment the viewer blocks, before the next load, and hide authors from other networks that the
 * viewer chose to hide on this device.
 */

export interface HiddenPeople {
  /** Open Media account IDs the viewer blocked. */
  ids: ReadonlySet<string>;
  /** Lower-case handles (without @) of other-network authors the viewer hid. */
  handles: ReadonlySet<string>;
}

export const nobodyHidden: HiddenPeople = { ids: new Set(), handles: new Set() };

export const handleKey = (handle: string) => handle.trim().replace(/^@/, '').toLocaleLowerCase();

/** True when content by this author should not be shown to the viewer. */
export function isHiddenAuthor(author: { id: string; handle: string }, hidden: HiddenPeople): boolean {
  return hidden.ids.has(author.id) || (hidden.handles.size > 0 && hidden.handles.has(handleKey(author.handle)));
}

/** The items whose author the viewer has not blocked or hidden. Returns the same array when nothing is hidden. */
export function withoutHidden<T extends { author: { id: string; handle: string } }>(items: readonly T[], hidden: HiddenPeople): T[] {
  if (!hidden.ids.size && !hidden.handles.size) return items as T[];
  const kept = items.filter((item) => !isHiddenAuthor(item.author, hidden));
  return kept.length === items.length ? items as T[] : kept;
}

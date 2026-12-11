import { chatNetworks, unreachableChatNetworks } from './chatNetworks';
import { crossPostNetworks, DestinationId, destinationNames } from './crossPosting';
import { BridgedNetwork } from './models';

/**
 * Settings → Connections lists every product once (ADR 0048: one capability, one place). A product
 * can do more than one thing: Instagram posts and Instagram chats are one row, not two. The app's
 * Connections section reads this list.
 */
export interface ConnectionProduct {
  /** Stable id, also the NetworkMark id. */
  id: string;
  name: string;
  /** Posts go here when it is connected (cross-posting). */
  post?: DestinationId;
  /** Its chats join Messages through a bridge (ADR 0011). */
  chat?: BridgedNetwork;
  /** Why it can't be connected at all, for products no one can reach. */
  unavailable?: string;
}

/** Chat bridges that are the same product as a posting network. */
const sameProduct: Partial<Record<BridgedNetwork, DestinationId>> = {
  bluesky: 'bluesky', instagram: 'instagram', linkedin: 'linkedin', twitter: 'x',
};

export const connectionProducts: ConnectionProduct[] = [
  ...crossPostNetworks.map((post): ConnectionProduct => {
    const chat = (Object.keys(sameProduct) as BridgedNetwork[]).find((id) => sameProduct[id] === post);
    return { id: post, name: destinationNames[post], post, ...(chat ? { chat } : {}) };
  }),
  ...chatNetworks.filter((network) => !sameProduct[network.id]).map((network): ConnectionProduct => ({ id: network.id, name: network.name, chat: network.id })),
  ...unreachableChatNetworks.map((network): ConnectionProduct => ({ id: network.name.toLowerCase().replace(/\s+/g, '-'), name: network.name, unavailable: network.reason })),
];

/** The product a posting network or chat bridge belongs to. */
export function connectionProductFor(network: string): ConnectionProduct | undefined {
  return connectionProducts.find((product) => product.id === network || product.post === network || product.chat === network);
}

/** What a product does, in a few words: “Posts and chats”, “Posts”, “Chats”. */
export function connectionAbilities(product: ConnectionProduct): string {
  if (product.post && product.chat) return 'Posts and chats';
  return product.post ? 'Posts' : product.chat ? 'Chats in Messages' : 'Not available';
}

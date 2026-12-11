import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chatNetworks, unreachableChatNetworks } from './chatNetworks';
import { connectionAbilities, connectionProductFor, connectionProducts } from './connectionDirectory';
import { crossPostNetworks } from './crossPosting';

test('every product appears exactly once in Connections', () => {
  const names = connectionProducts.map((product) => product.name.toLowerCase());
  assert.deepEqual(names.filter((name, index) => names.indexOf(name) !== index), []);
  const ids = connectionProducts.map((product) => product.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('every posting network and chat bridge has exactly one row', () => {
  for (const network of crossPostNetworks) assert.equal(connectionProducts.filter((product) => product.post === network).length, 1, network);
  for (const network of chatNetworks) assert.equal(connectionProducts.filter((product) => product.chat === network.id).length, 1, network.id);
  assert.equal(connectionProducts.filter((product) => product.unavailable).length, unreachableChatNetworks.length);
});

test('Instagram, LinkedIn, X and Bluesky are one row for posts and chats', () => {
  for (const [post, chat] of [['instagram', 'instagram'], ['linkedin', 'linkedin'], ['x', 'twitter'], ['bluesky', 'bluesky']]) {
    const product = connectionProductFor(chat);
    assert.equal(product?.post, post);
    assert.equal(product?.chat, chat);
    assert.equal(connectionAbilities(product!), 'Posts and chats');
  }
  assert.equal(connectionAbilities(connectionProductFor('whatsapp')!), 'Chats in Messages');
  assert.equal(connectionAbilities(connectionProductFor('farcaster')!), 'Posts');
});

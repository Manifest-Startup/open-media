import { useCallback, useEffect, useRef, useState } from 'react';

import { peekLaunchCache, readLaunchCache, writeLaunchCache } from '../data/launchCache';
import { loadPublicPosts, PostPage } from '../data/postService';
import { SocialPost } from '../domain/posts';

/**
 * Live public posts with keyset paging. `sessionKey` reloads when the viewer changes; `media: 'video'`
 * keeps only video posts (Clips).
 */
export function usePublicFeed(sessionKey?: string, enabled = true, media?: 'video') {
  // The first page as last seen, so the Feed draws at once; the server's page replaces it.
  const cacheKey = `feed.open-media.${media ?? 'all'}.${sessionKey ?? 'public'}`;
  const [posts, setPosts] = useState<SocialPost[]>(() => (enabled && peekLaunchCache<SocialPost[]>(cacheKey)) || []);
  const [cursor, setCursor] = useState<PostPage['cursor']>();
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState('');
  const sequence = useRef(0);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    const current = ++sequence.current;
    setLoading(true); setError('');
    try {
      const page = await loadPublicPosts({ media });
      if (current !== sequence.current) return;
      setPosts(page.posts); setCursor(page.cursor);
      writeLaunchCache(cacheKey, page.posts.slice(0, cachedPostCount));
    } catch (reason) {
      if (current === sequence.current) setError(messageFor(reason));
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }, [enabled, media, cacheKey]);

  const loadMore = useCallback(async () => {
    if (!cursor) return;
    const current = ++sequence.current;
    setLoading(true); setError('');
    try {
      const page = await loadPublicPosts({ before: cursor, media });
      if (current !== sequence.current) return;
      setPosts((existing) => [...existing, ...page.posts.filter((post) => !existing.some((item) => item.id === post.id))]);
      setCursor(page.cursor);
    } catch (reason) {
      if (current === sequence.current) setError(messageFor(reason));
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }, [cursor, media]);

  useEffect(() => {
    // Where the saved copy isn't readable synchronously (the phone apps), show it as soon as it's read.
    let active = true;
    if (enabled) readLaunchCache<SocialPost[]>(cacheKey).then((saved) => { if (active && saved?.length) setPosts((existing) => existing.length ? existing : saved); });
    refresh();
    return () => { active = false; };
  }, [refresh, sessionKey]);

  /** Newest page without touching state, for live updates. */
  const fetchLatest = useCallback(async () => enabled ? (await loadPublicPosts({ media })).posts : [], [enabled, media]);
  const addPosts = useCallback((incoming: SocialPost[]) => setPosts((existing) => [...incoming.filter((post) => !existing.some((item) => item.id === post.id)), ...existing]), []);

  const addPost = useCallback((post: SocialPost) => setPosts((existing) => [post, ...existing.filter((item) => item.id !== post.id)]), []);
  const removePost = useCallback((postId: string) => setPosts((existing) => existing.filter((item) => item.id !== postId)), []);

  return { posts, loading, error, hasMore: Boolean(cursor), refresh, loadMore, addPost, addPosts, removePost, fetchLatest };
}

/** How many posts of the first page are saved for the next launch. */
const cachedPostCount = 30;

function messageFor(reason: unknown) {
  return reason instanceof Error ? reason.message : 'Could not load posts.';
}

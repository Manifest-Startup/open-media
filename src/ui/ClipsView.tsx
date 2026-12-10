import Ionicons from './Icon';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, FlatList, Image, LayoutChangeEvent, Linking, ListRenderItem, NativeScrollEvent, NativeSyntheticEvent, Platform, Pressable, Share, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { usePostEngagement } from './PostActions';
import { ClipComments } from './ClipComments';
import { SafetyPanel } from './SafetyPanel';
import { useHiddenPeople } from './blockedPeople';
import { reportPost } from '../data/postService';
import { hiddenKey, postNetwork, withoutHidden } from '../domain/blocking';
import { lightHaptic } from './haptics';
import { PersonLink, targetForPost } from './people';
import { Text } from './Text';

import { networks, safeHttpsUrl, sourceName } from '../domain/networkPosts';
import { FeedLens, LensContext, rawLens } from '../domain/feedLenses';
import { explainFeedPost, selectFeed, SocialPost } from '../domain/posts';
import { formatRelativeTime } from '../domain/publicPosts';
import { ClipVideo } from './ClipVideo';
import { useMixedFeed } from './useMixedFeed';
import { TranslationNote, useTranslation } from './useTranslation';
import { VerifiedTickWithCard, personVerification } from './VerifiedSeal';
import { Loader } from './Loader';
import { usePageActive } from './stack';
import { appChip } from '../domain/appContext';

/**
 * Clips: the same canonical posts as Feed, shown as an immersive vertical stream of short videos
 * from Open Media, Farcaster, Lens, Hive, and DeSo. One clip per screen; swipe or scroll to the next. It is
 * continuous (more clips load near the end) and live: new clips are announced by a pill and added on
 * top when tapped, so the clip someone is watching never moves or gets interrupted. Clips are
 * filtered and ordered by the same lens as the Feed (ADR 0021): the person's own algorithm.
 */
export function ClipsView({ sessionKey, lens = rawLens, lensContext }: { sessionKey?: string; lens?: FeedLens; lensContext?: LensContext }) {
  const clips = useMixedFeed(sessionKey, 'clips');
  const signedIn = Boolean(sessionKey);
  // Stable where it matters: the clip being watched and the next one never move. Clips from later
  // pages and slower networks merge newest-first below them; tapped-in new clips go on top.
  const [order, setOrder] = useState<string[]>([]);
  const mergeOnTop = useRef(false);
  const activeRef = useRef(0);
  // Wait for every network's first page (at most 3 s) so the opening order is newest-first overall.
  const [settled, setSettled] = useState(false);
  const allLoaded = clips.sources.every((source) => !source.loading);
  useEffect(() => { const timer = setTimeout(() => setSettled(true), 3000); return () => clearTimeout(timer); }, []);
  useEffect(() => { if (allLoaded) setSettled(true); }, [allLoaded]);
  // A different lens (or a tuned one) reorders everything below the clip being watched.
  const lastLens = useRef(lens);
  useEffect(() => {
    if (!settled) return;
    const lensChanged = lastLens.current !== lens; lastLens.current = lens;
    // Only clips the lens keeps are shown; the watched clip and the next stay put even if a new lens drops them.
    const allowed = new Set(selectFeed(clips.posts, lens, lensContext).map((post) => post.id));
    const available = new Set(clips.posts.map((post) => post.id));
    setOrder((current) => {
      const known = new Set(current);
      const fresh = selectFeed(clips.posts.filter((post) => !known.has(post.id)), lens, lensContext).map((post) => post.id);
      const kept = current.filter((id) => available.has(id));
      if (!fresh.length && kept.length === current.length && !lensChanged) return current;
      const onTop = mergeOnTop.current; mergeOnTop.current = false;
      if (onTop) return [...fresh, ...kept.filter((id) => allowed.has(id))];
      const fixed = kept.slice(0, activeRef.current + 2);
      const below = new Set([...kept.slice(activeRef.current + 2), ...fresh]);
      return [...fixed, ...selectFeed(clips.posts.filter((post) => below.has(post.id)), lens, lensContext).map((post) => post.id)];
    });
  }, [clips.posts, settled, lens, lensContext]);
  const byId = useMemo(() => new Map(clips.posts.map((post) => [post.id, post])), [clips.posts]);
  const ordered = useMemo(() => order.map((id) => byId.get(id)).filter((post): post is SocialPost => Boolean(post)), [order, byId]);
  const scroller = useRef<FlatList<SocialPost>>(null);
  const [height, setHeight] = useState(0);
  const [active, setActive] = useState(0);
  // A page pushed over Clips (a profile, Settings) pauses the clip until Clips is in front again.
  const pageActive = usePageActive();
  activeRef.current = active;
  const [muted, setMuted] = useState(true);
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  // People the viewer blocked or hid disappear at once (App Store Review Guideline 1.2).
  const hidden = useHiddenPeople();
  const visible = useMemo(() => withoutHidden(ordered, hidden, postNetwork).filter((post) => !failed.has(post.id)), [ordered, hidden, failed]);

  useEffect(() => { if (visible.length && active >= visible.length - 3 && clips.hasMore && !clips.loadingMore && !clips.loading) clips.loadMore(); }, [active, visible.length, clips.hasMore, clips.loadingMore, clips.loading, clips.loadMore]);

  const onLayout = (event: LayoutChangeEvent) => setHeight(event.nativeEvent.layout.height);
  const onScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!height) return;
    const index = Math.max(0, Math.min(visible.length - 1, Math.round(nativeEvent.contentOffset.y / height)));
    if (index !== active) setActive(index);
  };
  const jumpToNew = () => { mergeOnTop.current = true; clips.showPending(); setActive(0); requestAnimationFrame(() => scroller.current?.scrollToOffset({ offset: 0, animated: false })); };
  const markFailed = useCallback((id: string) => setFailed((current) => new Set(current).add(id)), []);
  const toggleMute = useCallback(() => setMuted((value) => !value), []);
  // Virtualized with a fixed row height: only the clips around the one being watched exist at all
  // (players for ±1, posters and overlays for a few more), so a long session never piles up
  // full-screen images and overlays. Rows are memoized, so changing clips re-renders three rows, not all.
  const renderClip = useCallback<ListRenderItem<SocialPost>>(({ item, index }) => <Clip post={item} viewerId={sessionKey} lens={lens} lensContext={lensContext} signedIn={signedIn} height={height} active={index === active && pageActive} mounted={Math.abs(index - active) <= 1} muted={muted} onToggleMute={toggleMute} onFailed={markFailed} />, [sessionKey, lens, lensContext, signedIn, height, active, pageActive, muted, toggleMute, markFailed]);
  const clipLayout = useCallback((_: ArrayLike<SocialPost> | null | undefined, index: number) => ({ length: height, offset: height * index, index }), [height]);

  return <View style={styles.screen} onLayout={onLayout}>
    {height ? <FlatList
      ref={scroller}
      data={visible}
      keyExtractor={clipKey}
      renderItem={renderClip}
      getItemLayout={clipLayout}
      extraData={renderClip}
      pagingEnabled
      showsVerticalScrollIndicator={false}
      onScroll={onScroll}
      scrollEventThrottle={32}
      initialNumToRender={2}
      maxToRenderPerBatch={2}
      windowSize={3}
      removeClippedSubviews
      style={styles.screen}
      ListFooterComponent={clips.loadingMore ? <View style={[styles.status, { height: height / 3 }]}><Loader color="#FFFFFF" /></View> : null}
    /> : null}
    {clips.pendingCount > 0 ? <Pressable accessibilityRole="button" accessibilityLabel={`Show ${clips.pendingCount} new ${clips.pendingCount === 1 ? 'clip' : 'clips'}`} onPress={jumpToNew} style={styles.newClips}><Ionicons name="arrow-up" size={14} color="#111111" /><Text style={styles.newClipsText}>{clips.pendingCount} new {clips.pendingCount === 1 ? 'clip' : 'clips'}</Text></Pressable> : null}
    {(clips.loading || !settled) && !visible.length ? <View style={[StyleSheet.absoluteFill, styles.status]}><Loader color="#FFFFFF" /><Text style={styles.statusText}>Finding new clips…</Text></View> : null}
    {!clips.loading && settled && !visible.length ? <View style={[StyleSheet.absoluteFill, styles.status]}>
      <Ionicons name="film-outline" size={28} color="#B9B9B4" />
      <Text style={styles.statusText}>{clips.error || (clips.posts.length ? `Nothing here fits ${lens.name}. Choose Relevant or Raw in Feed to see every clip.` : 'No clips right now.')}</Text>
      <Pressable accessibilityRole="button" onPress={clips.refresh} style={styles.retry}><Text style={styles.retryText}>Try again</Text></Pressable>
    </View> : null}
  </View>;
}

const clipKey = (post: SocialPost) => post.id;

const compact = (value: number) => value >= 1_000_000 ? `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M` : value >= 1_000 ? `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1).replace(/\.0$/, '')}K` : String(value);

/** A round button on the clip's right edge, with its count underneath (the same rail as Manifest's Shorts). */
function RailButton({ icon, label, count, active, activeColor = '#FF375F', busy, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; count?: number; active?: boolean; activeColor?: string; busy?: boolean; onPress: () => void }) {
  return <Pressable onPress={onPress} disabled={busy} accessibilityRole="button" accessibilityLabel={count != null ? `${label}, ${count}` : label} accessibilityState={{ selected: Boolean(active), busy: Boolean(busy) }} hitSlop={6} style={styles.railButton}>
    <View style={styles.railCircle}><Ionicons name={icon} size={23} color={active ? activeColor : '#FFFFFF'} /></View>
    {count != null ? <Text style={styles.railCount}>{compact(count)}</Text> : null}
  </Pressable>;
}

function ClipAvatar({ uri, name }: { uri?: string; name: string }) {
  const [broken, setBroken] = useState(false);
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '?';
  return <View style={styles.avatar}>
    {uri && !broken ? <Image source={{ uri }} onError={() => setBroken(true)} style={styles.avatarImage} /> : <Text style={styles.avatarInitials}>{initials}</Text>}
  </View>;
}

const Clip = memo(function Clip({ post, viewerId, lens, lensContext, signedIn, height, active, mounted, muted, onToggleMute, onFailed }: { post: SocialPost; viewerId?: string; lens: FeedLens; lensContext?: LensContext; signedIn: boolean; height: number; active: boolean; mounted: boolean; muted: boolean; onToggleMute: () => void; onFailed: (id: string) => void }) {
  const media = post.media?.find((item) => item.kind === 'video');
  const [why, setWhy] = useState(false);
  const [safety, setSafety] = useState(false);
  const actions = usePostEngagement(post, signedIn);
  const { setCommentsOpen, setNotice } = actions;
  useEffect(() => { if (!active) { setWhy(false); setSafety(false); setCommentsOpen(false); setNotice(''); } }, [active, setCommentsOpen, setNotice]);
  const original = safeHttpsUrl(post.provenance.canonicalURL);
  // Open Media's own clips can be reported and their authors blocked; other networks' authors can be hidden.
  const nativeClip = post.provenance.connectorId === 'open-media';
  const own = Boolean(nativeClip && viewerId && viewerId === post.author.id);
  const network = sourceName(post.provenance.connectorId);
  const translation = useTranslation(post.id, [post.title ?? post.body]);
  const explanation = useMemo(() => why ? explainFeedPost(post, lens, lensContext) : undefined, [why, post, lens, lensContext]);
  const fail = useCallback(() => onFailed(post.id), [onFailed, post.id]);
  // "From Manifest" on clips an integrated app published (ADR 0041).
  const chip = post.appContext ? appChip(post.appContext) : null;
  // One tap mutes, two taps like (with a heart), as on Manifest's Shorts.
  const heart = useRef(new Animated.Value(0)).current;
  const lastTap = useRef(0);
  const single = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(single.current), []);
  const engagement = actions.engagement;
  const canLike = Boolean(engagement) && actions.routes.like.via !== 'none';
  const onTap = () => {
    const now = Date.now();
    if (now - lastTap.current < 280) {
      lastTap.current = 0; clearTimeout(single.current);
      // A like or unlike still on its way wins: a second request could land out of order.
      if (!canLike || actions.busy === 'like') return;
      heart.setValue(0);
      Animated.sequence([Animated.spring(heart, { toValue: 1, friction: 4, useNativeDriver: Platform.OS !== 'web' }), Animated.timing(heart, { toValue: 0, duration: 600, delay: 150, useNativeDriver: Platform.OS !== 'web' })]).start();
      if (!engagement?.liked) void actions.toggle('like'); else lightHaptic();
      return;
    }
    lastTap.current = now;
    single.current = setTimeout(onToggleMute, 280);
  };
  const share = () => {
    const url = original ?? '';
    if (Platform.OS === 'web') { if (url) Linking.openURL(url).catch(() => undefined); return; }
    Share.share({ message: [post.title ?? post.body.slice(0, 120), url].filter(Boolean).join(' ') }).catch(() => undefined);
  };
  if (!media?.url) return null;
  // Tall clips fill the screen; wide ones are shown whole rather than cropped.
  const fit = media.aspectRatio && media.aspectRatio > 0.8 ? 'contain' : 'cover';
  return <View style={[styles.clip, { height }]}>
    {mounted
      ? <ClipVideo uri={media.url} streaming={media.streaming} posterUrl={media.posterUrl} active={active} muted={muted} contentFit={fit} onError={fail} style={StyleSheet.absoluteFill} />
      : media.posterUrl ? <Image source={{ uri: media.posterUrl }} resizeMode={fit} style={StyleSheet.absoluteFill} /> : null}
    <Pressable accessibilityRole="button" accessibilityLabel={muted ? 'Turn sound on' : 'Mute'} accessibilityHint="Double tap twice quickly to like" onPress={onTap} style={StyleSheet.absoluteFill} />
    <Animated.View pointerEvents="none" style={[styles.heart, { top: height / 2 - 60, opacity: heart, transform: [{ scale: heart.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.2] }) }] }]}>
      <Ionicons name="heart" size={120} color="#FFFFFF" />
    </Animated.View>
    <LinearGradient pointerEvents="none" colors={['rgba(0,0,0,0.35)', 'transparent']} style={[styles.topShade]} />
    <LinearGradient pointerEvents="none" colors={['transparent', 'rgba(0,0,0,0.75)']} style={[styles.bottomShade, { height: height * 0.5 }]} />
    {muted && active ? <View pointerEvents="none" style={styles.mutedBadge}><Ionicons name="volume-mute" size={14} color="#FFFFFF" /></View> : null}

    <View pointerEvents="box-none" style={styles.rail}>
      {engagement ? <>
        <RailButton icon={engagement.liked ? 'heart' : 'heart-outline'} label="Like" count={engagement.likes} active={Boolean(engagement.liked)} busy={actions.busy === 'like'} onPress={() => void actions.toggle('like')} />
        <RailButton icon="chatbubble" label="Comments" count={engagement.replies} active={actions.commentsOpen} activeColor="#FFFFFF" onPress={() => { setSafety(false); actions.openComments(); }} />
        <RailButton icon="repeat" label="Reshare" count={engagement.reposts} active={Boolean(engagement.reshared)} activeColor="#30D158" busy={actions.busy === 'reshare'} onPress={() => void actions.toggle('reshare')} />
      </> : null}
      <RailButton icon="share-outline" label={Platform.OS === 'web' ? `Open on ${network}` : 'Share'} onPress={share} />
      {own ? null : <RailButton icon="ellipsis-horizontal" label="Report or block" active={safety} activeColor="#FFFFFF" onPress={() => { setCommentsOpen(false); setSafety((value) => !value); }} />}
    </View>

    <View pointerEvents="box-none" style={styles.overlay}>
      {actions.notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{actions.notice}</Text> : null}
      <PersonLink target={targetForPost(post)} label={`Open ${post.author.displayName}’s profile`} style={styles.authorLink}>
        <View style={styles.authorRow}>
          <ClipAvatar uri={post.author.avatarUrl} name={post.author.displayName} />
          <View style={styles.authorText}>
            <View style={styles.nameRow}>
              <Text numberOfLines={1} style={styles.author}>{post.author.displayName}</Text>
              {post.author.verified ? <VerifiedTickWithCard verification={personVerification(post.author.displayName)} /> : null}
            </View>
            <Text numberOfLines={1} style={styles.handle}>{[post.author.handle, network, formatRelativeTime(post.createdAt), media.durationSeconds ? `${Math.round(media.durationSeconds)}s` : ''].filter(Boolean).join(' · ')}</Text>
          </View>
        </View>
      </PersonLink>
      {post.title || post.body ? <Text numberOfLines={3} style={styles.body}>{translation.texts[0]}</Text> : null}
      <TranslationNote note={translation.note} style={styles.translationNote} />
      <View style={styles.meta}>
        {chip ? chip.url ? <Pressable accessibilityRole="link" accessibilityLabel={chip.accessibilityLabel} onPress={() => { Linking.openURL(chip.url!).catch(() => undefined); }} style={styles.pill}><Text style={styles.pillText}>{chip.label}</Text><Ionicons name="open-outline" size={12} color="#FFFFFF" /></Pressable> : <View style={styles.pill}><Text style={styles.pillText}>{chip.label}</Text></View> : null}
        {original ? <Pressable accessibilityRole="link" accessibilityLabel={`Open this clip on ${network}`} onPress={() => { Linking.openURL(original).catch(() => undefined); }} style={styles.pill}><Ionicons name="arrow-up-outline" size={12} color="#FFFFFF" style={styles.diagonal} /><Text style={styles.pillText}>View on {network}</Text></Pressable> : null}
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: why }} onPress={() => setWhy((value) => !value)} style={styles.pill}><Ionicons name="sparkles-outline" size={12} color="#FFFFFF" /><Text style={styles.pillText}>Why this?</Text></Pressable>
      </View>
      {why && explanation ? <View style={styles.why}>
        {explanation.used.map((item) => <Text key={item} style={styles.whyText}>✓ {item}</Text>)}
        <Text style={styles.whyText}>{explanation.lens}: {explanation.rules.join(' · ')}</Text>
        {explanation.scoring.map((item) => <Text key={item} style={styles.whyText}>{item}</Text>)}
        {explanation.filters.map((item) => <Text key={item} style={styles.whyText}>· {item}</Text>)}
        <Text style={styles.whyNote}>Filtered clips stay on {network}; Open Media only leaves them out of Clips.{networks[post.provenance.connectorId as keyof typeof networks] ? ` ${networks[post.provenance.connectorId as keyof typeof networks].about}` : ''}</Text>
      </View> : null}
    </View>

    {safety ? <View style={styles.safety}><SafetyPanel tone="dark" subject="clip" handle={post.author.handle} hideKey={hiddenKey(post.provenance.connectorId, post.author)} blockId={nativeClip && signedIn ? post.author.id : undefined} onReport={nativeClip && signedIn ? (reason) => reportPost(post.id, reason) : undefined} reportNote={nativeClip && !signedIn ? 'Sign in to report it to Open Media. You can hide its author on this device now.' : undefined} onClose={() => setSafety(false)} /></View> : null}
    {actions.commentsOpen ? <ClipComments post={post} route={actions.routes.comment} signedIn={signedIn} count={engagement?.replies ?? 0} maxHeight={height * 0.62} onClose={() => setCommentsOpen(false)} setEngagement={actions.setEngagement} /> : null}
  </View>;
});

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000000' },
  clip: { width: '100%', backgroundColor: '#000000', overflow: 'hidden' },
  heart: { position: 'absolute', alignSelf: 'center' },
  topShade: { position: 'absolute', left: 0, right: 0, top: 0, height: 140 },
  bottomShade: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  mutedBadge: { position: 'absolute', top: 64, right: 16, padding: 8, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.35)' },
  rail: { position: 'absolute', right: 12, bottom: 28, gap: 18, alignItems: 'center' },
  railButton: { alignItems: 'center', gap: 3 },
  railCircle: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.28)' },
  railCount: { color: '#FFFFFF', fontSize: 12, fontWeight: '600', textShadowColor: 'rgba(0,0,0,0.5)', textShadowRadius: 4 },
  overlay: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingLeft: 18, paddingRight: 84, paddingBottom: 24, gap: 8 },
  notice: { alignSelf: 'flex-start', color: '#FFFFFF', fontSize: 12, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, overflow: 'hidden', backgroundColor: 'rgba(0,0,0,0.55)' },
  authorLink: { alignSelf: 'flex-start' },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  avatar: { width: 36, height: 36, borderRadius: 18, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.22)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)' },
  avatarImage: { width: '100%', height: '100%' },
  avatarInitials: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  authorText: { flexShrink: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  author: { flexShrink: 1, color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  handle: { color: 'rgba(255,255,255,0.75)', fontSize: 12 },
  body: { color: '#FFFFFF', fontSize: 15, lineHeight: 21, opacity: 0.92 },
  translationNote: { color: 'rgba(255,255,255,0.75)' },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 2 },
  pill: { minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.18)' },
  pillText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  diagonal: { transform: [{ rotate: '45deg' }] },
  why: { marginTop: 4, padding: 12, gap: 3, borderRadius: 12, backgroundColor: 'rgba(20,20,20,0.85)' },
  whyText: { color: '#E8E8E3', fontSize: 12, lineHeight: 17 },
  whyNote: { marginTop: 4, color: '#A4A49E', fontSize: 11, lineHeight: 15 },
  safety: { position: 'absolute', left: 12, right: 12, bottom: 24 },
  newClips: { position: 'absolute', zIndex: 10, top: 16, alignSelf: 'center', minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, borderRadius: 18, backgroundColor: '#FFFFFF' },
  newClipsText: { color: '#111111', fontSize: 13, fontWeight: '700' },
  status: { alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: '#000000' },
  statusText: { color: '#D8D8D3', fontSize: 14, textAlign: 'center', paddingHorizontal: 24 },
  retry: { minHeight: 40, paddingHorizontal: 18, justifyContent: 'center', borderRadius: 20, borderWidth: 1, borderColor: '#555551' },
  retryText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
});

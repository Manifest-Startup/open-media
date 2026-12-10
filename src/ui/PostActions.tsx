import Ionicons from './Icon';
import { useThemedStyles } from './useThemedStyles';
import { memo, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, View } from 'react-native';

import { createClientId } from '../data/openMediaService';
import { addPostComment, addWebItemComment, canUndoOnNetwork, interactOnNetwork, loadNetworkReplies, loadPostComments, loadWebItemComments, loadWebItemEngagement, networkInteractionsDone, setPostLike, undoOnNetwork, setPostReshare, setWebItemLike, setWebItemReshare } from '../data/interactionService';
import { NetworkId, networks } from '../domain/networkPosts';
import { applyInteraction, InteractionKind, interactionLabel, interactionRoute, InteractionRoute, maxCommentLength, PostComment, webItemUrl } from '../domain/postInteractions';
import { PostEngagement, SocialPost } from '../domain/posts';
import { formatRelativeTime } from '../domain/publicPosts';
import { ThemeColors } from '../theme';
import { useOpenMediaTheme } from '../themeContext';
import { RichText } from './RichText';
import { Text, TextInput } from './Text';
import { useConnectedHandles } from './useCrossPosting';
import { TranslationNote, useTranslation } from './useTranslation';
import { Loader } from './Loader';
import { lightHaptic } from './haptics';
import { useHiddenPeople } from './blockedPeople';
import { usePeople } from './people';
import { SafetyPanel } from './SafetyPanel';
import { reportComment } from '../data/postService';
import { hiddenKey, openMediaNetwork, withoutHidden } from '../domain/blocking';

const zero: PostEngagement = { replies: 0, reposts: 0, likes: 0, liked: false, reshared: false };

/**
 * The comment, reshare, and like icons under a post. Open Media posts, web feed items and events are
 * acted on in Open Media; links (web feed items and events) also on Farcaster through the person's
 * connected cross-posting account, with Farcaster's own likes, recasts and replies counted in. Posts
 * from another network go through the connected account there, or, without one, the icon opens the
 * post on its network. `children` (the post's links) follow the icons.
 */
/**
 * Like, reshare and comment state for one post, with the same routing as the icons under a post
 * (Open Media, web items, other networks through a connected account, or open it there). Clips
 * use it for their side rail, so both act exactly alike.
 */
export function usePostEngagement(post: SocialPost, signedIn: boolean) {
  const native = post.provenance.connectorId === 'open-media';
  const item = useMemo(() => webItemUrl(post), [post]);
  const [engagement, setEngagement] = useState<PostEngagement | undefined>(post.engagement ?? (native || item ? zero : undefined));
  useEffect(() => { setEngagement(post.engagement ?? (native || item ? zero : undefined)); }, [post.engagement, native, item]);
  // A web feed item's counts come from Open Media, asked for with the other cards on screen.
  useEffect(() => {
    if (!item) return;
    let live = true;
    loadWebItemEngagement(item).then((loaded) => { if (live) setEngagement(loaded); }).catch(() => undefined);
    return () => { live = false; };
  }, [item, signedIn]);
  const connected = useConnectedHandles() as Partial<Record<NetworkId, string>>;
  const routes = useMemo(() => ({
    like: interactionRoute(post, 'like', { signedIn, connected }),
    comment: interactionRoute(post, 'comment', { signedIn, connected }),
    reshare: interactionRoute(post, 'reshare', { signedIn, connected }),
  }), [post, signedIn, connected]);
  const [busy, setBusy] = useState<InteractionKind>();
  const [notice, setNotice] = useState('');
  const [commentsOpen, setCommentsOpen] = useState(false);

  // External likes and reshares sent from this device stay filled after a reload.
  useEffect(() => {
    if (native || item) return;
    let live = true;
    networkInteractionsDone(post.id).then((done) => { if (live && (done.liked || done.reshared)) setEngagement((current) => current && { ...current, liked: done.liked || current.liked, reshared: done.reshared || current.reshared }); }).catch(() => undefined);
    return () => { live = false; };
  }, [native, post.id]);

  const toggle = async (kind: 'like' | 'reshare') => {
    // One like or reshare at a time: a second request could land out of order and undo the first.
    if (!engagement || busy) return;
    const route = routes[kind];
    if (route.via === 'open') { Linking.openURL(route.url).catch(() => undefined); return; }
    if (route.via === 'sign-in') { setNotice('Sign in to like, comment, or reshare.'); return; }
    if (route.via !== 'open-media' && route.via !== 'web' && route.via !== 'network') return;
    const active = Boolean(kind === 'like' ? engagement.liked : engagement.reshared);
    // Farcaster lets Open Media take a like or recast back (ADR 0039); other networks are undone there.
    if (route.via === 'network' && active && !(await canUndoOnNetwork(route.network))) { setNotice(`${kind === 'like' ? 'Liked' : 'Reshared'} on ${networks[route.network].displayName}. To undo it, use ${networks[route.network].displayName}.`); return; }
    const before = engagement;
    if (!active) lightHaptic();
    setEngagement(applyInteraction(engagement, kind, !active)); setNotice(''); setBusy(kind);
    try {
      if (route.via === 'open-media') setEngagement(await (kind === 'like' ? setPostLike(post.id, !active) : setPostReshare(post.id, !active)));
      else if (route.via === 'web') {
        // Kept in Open Media, and also sent to Farcaster when the person connected it for cross-posting.
        const result = await (kind === 'like' ? setWebItemLike(route.url, !active) : setWebItemReshare(route.url, !active));
        setEngagement(result.engagement);
        if (result.note) setNotice(result.note);
      }
      else if (active) {
        await undoOnNetwork(post.id, route.target, kind);
        setNotice(`${kind === 'like' ? 'Like' : 'Reshare'} taken back on ${networks[route.network].displayName}.`);
      }
      else {
        await interactOnNetwork(post.id, route.target, { kind });
        setNotice(`${kind === 'like' ? 'Liked' : 'Reshared'} on ${networks[route.network].displayName} as ${route.handle}.`);
      }
    } catch (error) {
      setEngagement(before);
      setNotice(error instanceof Error ? error.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(undefined);
    }
  };
  const openComments = () => {
    const route = routes.comment;
    if (route.via === 'open') { Linking.openURL(route.url).catch(() => undefined); return; }
    if (route.via === 'open-media' || route.via === 'web' || route.via === 'network' || route.via === 'read') setCommentsOpen((open) => !open);
  };

  return { engagement, routes, busy, notice, setNotice, commentsOpen, setCommentsOpen, setEngagement, toggle, openComments };
}

export function PostActions({ post, signedIn, children }: { post: SocialPost; signedIn: boolean; children?: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  const { engagement, routes, busy, notice, commentsOpen, setEngagement, toggle, openComments } = usePostEngagement(post, signedIn);
  if (!engagement) return <View style={styles.actions}>{children}</View>;

  return <>
    <View style={styles.actions}>
      <Action icon="chatbubble-outline" activeIcon="chatbubble" active={commentsOpen} count={engagement.replies} route={routes.comment} label={interactionLabel('comment', engagement, routes.comment)} expanded={commentsOpen} onPress={openComments} />
      <Action icon="repeat-outline" activeIcon="repeat" active={Boolean(engagement.reshared)} count={engagement.reposts} route={routes.reshare} label={interactionLabel('reshare', engagement, routes.reshare)} busy={busy === 'reshare'} onPress={() => toggle('reshare')} />
      <Action icon="heart-outline" activeIcon="heart" active={Boolean(engagement.liked)} count={engagement.likes} route={routes.like} label={interactionLabel('like', engagement, routes.like)} busy={busy === 'like'} onPress={() => toggle('like')} />
      {children}
    </View>
    {notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}
    {commentsOpen ? <Comments post={post} route={routes.comment} signedIn={signedIn} onCommented={() => setEngagement((current) => current && { ...current, replies: current.replies + 1 })} onLoaded={(count) => setEngagement((current) => current && count > current.replies ? { ...current, replies: count } : current)} /> : null}
  </>;
}

function Action({ icon, activeIcon, active, count, route, label, busy = false, expanded, onPress }: { icon: keyof typeof Ionicons.glyphMap; activeIcon: keyof typeof Ionicons.glyphMap; active: boolean; count: number; route: InteractionRoute; label: string; busy?: boolean; expanded?: boolean; onPress: () => void }) {
  const { colors } = useOpenMediaTheme(); const styles = useThemedStyles(createStyles);
  const content = <><Ionicons name={active ? activeIcon : icon} size={17} color={active ? colors.text : colors.textSecondary} /><Text style={[styles.actionText, active && styles.actionTextActive]}>{count}</Text></>;
  // A post with no way to act (for example an event) keeps plain counts, never a button that does nothing.
  if (route.via === 'none') return <View accessible accessibilityLabel={label} style={styles.action}>{content}</View>;
  return <Pressable accessibilityRole={route.via === 'open' ? 'link' : 'button'} accessibilityLabel={label} accessibilityState={{ busy, ...(expanded === undefined ? { selected: active } : { expanded }) }} disabled={busy} onPress={onPress} hitSlop={6} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>{content}</Pressable>;
}

/**
 * An event's Register action, drawn like the like and reshare icons: a ticket (the metaphor event apps
 * use for getting in) with a one-word label where the others show a count. It opens the official page,
 * where people register themselves; Open Media can't see whether they did, so it has no filled state.
 */
export function RegisterAction({ url, label, short }: { url: string; label: string; short: string }) {
  const { colors } = useOpenMediaTheme(); const styles = useThemedStyles(createStyles);
  const [hovered, setHovered] = useState(false);
  return <View style={styles.tipAnchor}>
    {/* React Native Web drops `title`, so web gets its tooltip here; phones read the label instead. */}
    {hovered && Platform.OS === 'web' ? <View pointerEvents="none" style={styles.tip}><Text numberOfLines={1} style={styles.tipText}>{label}</Text></View> : null}
    <Pressable accessibilityRole="link" accessibilityLabel={label} accessibilityHint="Opens the official page" onPress={() => { Linking.openURL(url).catch(() => undefined); }} onHoverIn={() => setHovered(true)} onHoverOut={() => setHovered(false)} hitSlop={6} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
      <Ionicons name="ticket-outline" size={17} color={hovered ? colors.text : colors.textSecondary} />
      <Text style={[styles.actionText, hovered && styles.actionTextActive]}>{short}</Text>
    </Pressable>
  </View>;
}

/** A comment, in the reader's language when it was written in another. */
function CommentBody({ comment, source, style }: { comment: PostComment; source: string; style: object }) {
  const translation = useTranslation(comment.id, [comment.body]);
  return <><RichText text={translation.texts[0]} source={source} style={style} /><TranslationNote note={translation.note} /></>;
}

type CommentsInput = { post: SocialPost; route: InteractionRoute; signedIn: boolean; onCommented: () => void; /** How many replies the network actually has, when it is more than the post's count said. */ onLoaded?: (count: number) => void };

/** Loading, listing and sending a post's comments; `Comments` and the Clips sheet draw it differently. */
export function useComments({ post, route, onCommented, onLoaded }: CommentsInput) {
  // Comments kept in Open Media: on its own posts, and on web feed items by article link.
  const native = route.via === 'open-media' || route.via === 'web';
  const itemUrl = route.via === 'web' ? route.url : undefined;
  const [comments, setComments] = useState<PostComment[]>();
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState('');
  // One client ID per draft keeps a retried send from commenting twice.
  const clientId = useRef(createClientId());
  // Replies already on the post's own network (Farcaster, ADR 0039) show above the reply box.
  const networkTarget = route.via === 'network' || route.via === 'read' ? route.target : undefined;
  const listed = native || networkTarget?.network === 'farcaster';
  useEffect(() => {
    let live = true;
    const load = native ? (itemUrl ? loadWebItemComments(itemUrl) : loadPostComments(post.id)) : networkTarget ? loadNetworkReplies(networkTarget) : undefined;
    load?.then((items) => { if (live && items) { setComments(items); if (!native) onLoaded?.(items.length); } }).catch((reason) => { if (live && native) setError(reason instanceof Error ? reason.message : 'Comments didn’t load.'); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native, itemUrl, post.id]);
  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true); setError(''); setSent('');
    try {
      if (route.via === 'open-media' || route.via === 'web') {
        if (route.via === 'web') {
          const result = await addWebItemComment(route.url, clientId.current, text);
          setComments((current) => [...(current ?? []), result.comment]);
          if (result.note) setSent(result.note);
        } else {
          const comment = await addPostComment(post.id, clientId.current, text);
          setComments((current) => [...(current ?? []), comment]);
        }
      } else if (route.via === 'network') {
        await interactOnNetwork(post.id, route.target, { kind: 'comment', text, idempotencyKey: clientId.current });
        setSent(`Your reply is on ${networks[route.network].displayName}, posted as ${route.handle}.`);
      }
      setDraft(''); clientId.current = createClientId(); onCommented();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Your comment didn’t send. Try again.');
    } finally {
      setSending(false);
    }
  };
  // Comments by people the viewer blocked or hid are left out at once (App Store Review Guideline 1.2).
  const hidden = useHiddenPeople();
  const shown = useMemo(() => comments && withoutHidden(comments, hidden, (comment) => commentNetwork(comment, native, post)), [comments, hidden, native, post]);
  return { native, listed, comments: shown, error, draft, setDraft, sending, sent, send };
}

export type CommentsState = ReturnType<typeof useComments>;

/** Where a comment's author lives: Open Media (its own posts and web feed items) unless the comment was read from another network. */
function commentNetwork(comment: PostComment, native: boolean, post: SocialPost): string {
  return comment.network ?? (native ? openMediaNetwork : post.provenance.connectorId);
}

/** One comment: who, when, and the text in the reader's language. */
export const CommentRow = memo(function CommentRow({ comment, post, native }: { comment: PostComment; post: SocialPost; native: boolean }) {
  const { colors } = useOpenMediaTheme();
  const styles = useThemedStyles(createStyles);
  const me = usePeople()?.me;
  const [safety, setSafety] = useState(false);
  // Comments kept in Open Media can be reported and their authors blocked; replies read from another network can be hidden.
  const network = commentNetwork(comment, native, post);
  const openMedia = network === openMediaNetwork;
  const signedIn = Boolean(me?.id);
  const own = Boolean(openMedia && me?.id && me.id === comment.author.id);
  return <View style={styles.comment}>
    <View style={styles.commentTop}>
      <Text numberOfLines={1} style={[styles.commentMeta, styles.commentMetaText]}><Text style={styles.commentAuthor}>{comment.author.displayName}</Text> {comment.author.handle} · {formatRelativeTime(comment.createdAt)}{native && comment.network === 'farcaster' ? ' · on Farcaster' : comment.farcasterHash ? ' · also on Farcaster' : ''}</Text>
      {own ? null : <Pressable accessibilityRole="button" accessibilityLabel={`Report or block ${comment.author.handle}`} accessibilityState={{ expanded: safety }} hitSlop={8} onPress={() => setSafety((value) => !value)}><Ionicons name="ellipsis-horizontal" size={16} color={colors.textSecondary} /></Pressable>}
    </View>
    <CommentBody comment={comment} source={comment.network ?? post.provenance.connectorId} style={styles.commentBody} />
    {safety ? <SafetyPanel subject="comment" handle={comment.author.handle} hideKey={hiddenKey(network, comment.author)} blockId={openMedia && signedIn ? comment.author.id : undefined} onReport={openMedia && signedIn ? (reason) => reportComment(comment.id, reason) : undefined} reportNote={openMedia && !signedIn ? 'Sign in to report it to Open Media. You can hide its author on this device now.' : undefined} onClose={() => setSafety(false)} /> : null}
  </View>;
});

/** Loading and "no comments yet", shown above the list. */
export function CommentsStatus({ state }: { state: CommentsState }) {
  const { colors } = useOpenMediaTheme(); const styles = useThemedStyles(createStyles);
  return <>
    {state.listed && state.comments === undefined && !state.error ? <Loader color={colors.textSecondary} /> : null}
    {state.listed && state.comments?.length === 0 ? <Text style={styles.commentMeta}>{state.native ? 'No comments yet.' : 'No replies yet.'}</Text> : null}
  </>;
}

/** Notes, errors and the reply box, shown below the list. */
export function CommentComposer({ state, route, signedIn }: { state: CommentsState; route: InteractionRoute; signedIn: boolean }) {
  const { colors } = useOpenMediaTheme(); const styles = useThemedStyles(createStyles);
  const placeholder = route.via === 'network' ? `Reply on ${networks[route.network].displayName} as ${route.handle}…` : 'Add a comment…';
  return <>
    {!state.native && route.via === 'network' ? <Text style={styles.commentMeta}>Other replies are on {networks[route.network].displayName}.</Text> : null}
    {state.error ? <Text accessibilityLiveRegion="assertive" style={styles.error}>{state.error}</Text> : null}
    {state.sent ? <Text accessibilityLiveRegion="polite" style={styles.commentMeta}>{state.sent}</Text> : null}
    {route.via === 'read' ? <Text style={styles.commentMeta}><Text accessibilityRole="link" onPress={() => { Linking.openURL(route.url).catch(() => undefined); }} style={styles.commentAuthor}>Reply on {route.name}</Text>, or connect {route.name} in Settings → Cross-posting to reply here.</Text>
    : signedIn ? <View style={styles.commentField}>
      <TextInput accessibilityLabel={placeholder.replace('…', '')} value={state.draft} onChangeText={state.setDraft} placeholder={placeholder} placeholderTextColor={colors.textTertiary} maxLength={maxCommentLength} editable={!state.sending} returnKeyType="send" submitBehavior="submit" onSubmitEditing={state.send} style={styles.commentInput} />
      {state.sending ? <Loader color={colors.textSecondary} /> : null}
    </View> : <Text style={styles.commentMeta}>Sign in to comment.</Text>}
  </>;
}

/** A post's comments under it in the Feed. */
export function Comments(props: CommentsInput) {
  const styles = useThemedStyles(createStyles);
  const state = useComments(props);
  return <View style={styles.comments}>
    <CommentsStatus state={state} />
    {state.comments?.map((comment) => <CommentRow key={comment.id} comment={comment} post={props.post} native={state.native} />)}
    <CommentComposer state={state} route={props.route} signedIn={props.signedIn} />
  </View>;
}

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  actions: { marginTop: 12, marginLeft: -2, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 24, rowGap: 4 },
  action: { minHeight: 32, minWidth: 32, flexDirection: 'row', alignItems: 'center', gap: 6 },
  pressed: { opacity: 0.5 },
  tipAnchor: { position: 'relative' },
  tip: { position: 'absolute', bottom: '100%', left: -8, marginBottom: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: colors.text, zIndex: 10, width: 'max-content' } as object,
  tipText: { color: colors.surface, fontSize: 11, fontWeight: '600' },
  actionText: { color: colors.textSecondary, fontSize: 12 },
  actionTextActive: { color: colors.text, fontWeight: '700' },
  notice: { marginTop: 6, color: colors.textSecondary, fontSize: 12, lineHeight: 17 },
  error: { color: colors.danger, fontSize: 12, lineHeight: 17 },
  comments: { marginTop: 10, padding: 12, gap: 10, borderRadius: 14, backgroundColor: colors.chrome },
  comment: { gap: 2 },
  commentTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  commentMetaText: { flex: 1 },
  commentAuthor: { color: colors.text, fontWeight: '700' },
  commentMeta: { color: colors.textSecondary, fontSize: 12, lineHeight: 17 },
  commentBody: { color: colors.text, fontSize: 15, lineHeight: 21 },
  commentField: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  commentInput: { flex: 1, minHeight: 40, paddingHorizontal: 12, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, color: colors.text, fontSize: 14, outlineStyle: 'none' } as object,
});

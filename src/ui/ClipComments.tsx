import Ionicons from './Icon';
import { Dispatch, SetStateAction, useCallback } from 'react';
import { FlatList, ListRenderItem, Pressable, StyleSheet, View } from 'react-native';

import { InteractionRoute, PostComment } from '../domain/postInteractions';
import { PostEngagement, SocialPost } from '../domain/posts';
import { useOpenMediaTheme } from '../themeContext';
import { CommentComposer, CommentRow, CommentsStatus, useComments } from './PostActions';
import { Text } from './Text';

const commentKey = (comment: PostComment) => comment.id;

const compact = (value: number) => value >= 1_000 ? `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1).replace(/\.0$/, '')}K` : String(value);

/**
 * A clip's comments in a sheet over the bottom of the video, in the app's own colours. A post can
 * have a hundred replies, so they are a virtualized list of memoized rows; the reply box stays
 * pinned under it.
 */
export function ClipComments({ post, route, signedIn, count, maxHeight, onClose, setEngagement }: { post: SocialPost; route: InteractionRoute; signedIn: boolean; count: number; maxHeight: number; onClose: () => void; setEngagement: Dispatch<SetStateAction<PostEngagement | undefined>> }) {
  const { colors } = useOpenMediaTheme();
  const state = useComments({ post, route, signedIn, onCommented: () => setEngagement((current) => current && { ...current, replies: current.replies + 1 }), onLoaded: (loaded) => setEngagement((current) => current && loaded > current.replies ? { ...current, replies: loaded } : current) });
  const renderComment = useCallback<ListRenderItem<PostComment>>(({ item }) => <CommentRow comment={item} post={post} native={state.native} />, [post, state.native]);
  return <View style={[styles.sheet, { maxHeight, backgroundColor: colors.surface }]}>
    <View style={[styles.header, { borderBottomColor: colors.border }]}>
      <Text style={[styles.title, { color: colors.text }]}>{count ? `${compact(count)} comments` : 'Comments'}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Close comments" hitSlop={8} onPress={onClose}><Ionicons name="close" size={22} color={colors.text} /></Pressable>
    </View>
    <FlatList data={state.comments ?? []} keyExtractor={commentKey} renderItem={renderComment} ListHeaderComponent={<CommentsStatus state={state} />} keyboardShouldPersistTaps="handled" initialNumToRender={8} maxToRenderPerBatch={8} windowSize={5} removeClippedSubviews contentContainerStyle={styles.body} />
    <View style={[styles.composer, { borderTopColor: colors.border }]}><CommentComposer state={state} route={route} signedIn={signedIn} /></View>
  </View>;
}

const styles = StyleSheet.create({
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopLeftRadius: 18, borderTopRightRadius: 18, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { fontSize: 15, fontWeight: '700' },
  body: { padding: 16, gap: 12 },
  composer: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 16, gap: 6, borderTopWidth: StyleSheet.hairlineWidth },
});

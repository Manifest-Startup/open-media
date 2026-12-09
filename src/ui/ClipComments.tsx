import Ionicons from './Icon';
import { Dispatch, SetStateAction } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { InteractionRoute } from '../domain/postInteractions';
import { PostEngagement, SocialPost } from '../domain/posts';
import { useOpenMediaTheme } from '../themeContext';
import { Comments } from './PostActions';
import { Text } from './Text';

const compact = (value: number) => value >= 1_000 ? `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1).replace(/\.0$/, '')}K` : String(value);

/** A clip's comments in a sheet over the bottom of the video, in the app's own colours. */
export function ClipComments({ post, route, signedIn, count, maxHeight, onClose, setEngagement }: { post: SocialPost; route: InteractionRoute; signedIn: boolean; count: number; maxHeight: number; onClose: () => void; setEngagement: Dispatch<SetStateAction<PostEngagement | undefined>> }) {
  const { colors } = useOpenMediaTheme();
  return <View style={[styles.sheet, { maxHeight, backgroundColor: colors.surface }]}>
    <View style={[styles.header, { borderBottomColor: colors.border }]}>
      <Text style={[styles.title, { color: colors.text }]}>{count ? `${compact(count)} comments` : 'Comments'}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Close comments" hitSlop={8} onPress={onClose}><Ionicons name="close" size={22} color={colors.text} /></Pressable>
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
      <Comments post={post} route={route} signedIn={signedIn} onCommented={() => setEngagement((current) => current && { ...current, replies: current.replies + 1 })} onLoaded={(loaded) => setEngagement((current) => current && loaded > current.replies ? { ...current, replies: loaded } : current)} />
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopLeftRadius: 18, borderTopRightRadius: 18, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { fontSize: 15, fontWeight: '700' },
  body: { padding: 16 },
});

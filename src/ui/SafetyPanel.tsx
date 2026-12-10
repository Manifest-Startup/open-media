import Ionicons from './Icon';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { reportChoices, ReportReason } from '../domain/listingSafety';
import { useOpenMediaTheme } from '../themeContext';
import { blockPerson, hideAuthor } from './blockedPeople';
import { Loader } from './Loader';
import { Text } from './Text';

export type SafetySubject = 'clip' | 'comment' | 'person' | 'post';

const subjectName: Record<SafetySubject, string> = { clip: 'this clip', comment: 'this comment', person: 'this person', post: 'this post' };

/**
 * Report and Block in one small panel (App Store Review Guideline 1.2), used on clips, comments and
 * profiles. Reports go to Open Media's review queue, which a person reviews within 24 hours. An
 * Open Media account is blocked on the server and disappears from every screen at once; an author
 * from another network can't be blocked there, so they are hidden on this device instead.
 */
export function SafetyPanel({ subject, handle, hideKey, blockId, onReport, reportNote = 'This came from another network. Report it there, or hide its author here.', onDone, onClose, tone = 'surface' }: {
  subject: SafetySubject;
  /** The author's handle, shown in the Block line. */
  handle: string;
  /** The author's on-device identity (`hiddenKey`), used when they can't be blocked on the server. */
  hideKey: string;
  /** The author's Open Media account ID; without one, the author can only be hidden on this device. */
  blockId?: string;
  /** Sends a report; omitted where the content can't be reported to Open Media (another network's post). */
  onReport?: (reason: ReportReason) => Promise<void>;
  /** Shown instead of the report choices when `onReport` is omitted. */
  reportNote?: string;
  /** Called after a block or hide, so the screen can leave the hidden content. */
  onDone?: () => void;
  onClose: () => void;
  tone?: 'surface' | 'dark';
}) {
  const { colors } = useOpenMediaTheme();
  const dark = tone === 'dark';
  const text = dark ? '#FFFFFF' : colors.text;
  const secondary = dark ? 'rgba(255,255,255,0.72)' : colors.textSecondary;
  const border = dark ? 'rgba(255,255,255,0.25)' : colors.border;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const who = `@${handle.replace(/^@/, '')}`;
  const run = async (action: () => Promise<void>, done: string, after?: () => void) => {
    setBusy(true); setNotice('');
    try { await action(); setNotice(done); after?.(); }
    catch (reason) { setNotice(reason instanceof Error ? reason.message : 'That didn’t work. Try again.'); }
    finally { setBusy(false); }
  };
  const block = () => run(async () => {
    if (blockId) await blockPerson(blockId, true);
    else hideAuthor(hideKey, true);
  }, blockId ? `${who} is blocked. You won’t see their posts, clips or comments, and they can’t message you. You can unblock them from their profile.` : `${who} is hidden on this device. You can show them again from their profile.`, onDone);
  const chip = { borderColor: border };
  return <View accessibilityLabel={`Report or block, ${subjectName[subject]}`} style={[styles.panel, { backgroundColor: dark ? 'rgba(20,20,20,0.94)' : colors.surface, borderColor: border }]}>
    <View style={styles.header}>
      <Text style={[styles.title, { color: text }]}>Report or block</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} onPress={onClose}><Ionicons name="close" size={20} color={text} /></Pressable>
    </View>
    {busy ? <Loader color={text} /> : notice ? <Text accessibilityLiveRegion="polite" style={[styles.copy, { color: text }]}>{notice}</Text> : confirming ? <>
      <Text style={[styles.copy, { color: text }]}>{blockId ? `Block ${who}? Their posts, clips and comments disappear for you, and neither of you can message the other. You can unblock them later.` : `Hide ${who}? Their posts, clips and comments from their network won’t be shown on this device.`}</Text>
      <View style={styles.row}>
        <Pressable accessibilityRole="button" onPress={block} style={[styles.chip, { borderColor: colors.danger }]}><Text style={[styles.chipText, { color: colors.danger }]}>{blockId ? 'Block' : 'Hide'}</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={() => setConfirming(false)} style={[styles.chip, chip]}><Text style={[styles.chipText, { color: text }]}>Cancel</Text></Pressable>
      </View>
    </> : <>
      {onReport ? <>
        <View style={styles.label}><Ionicons name="flag-outline" size={15} color={text} /><Text style={[styles.copy, { color: text }]}>{`Report ${subjectName[subject]}`}</Text></View>
        <View style={styles.row}>{reportChoices(false).map(([reason, label]) => <Pressable key={reason} accessibilityRole="button" accessibilityLabel={`Report ${subjectName[subject]} for ${label.toLowerCase()}`} onPress={() => run(() => onReport(reason), 'Thanks for reporting. A person at Open Media reviews every report within 24 hours and removes content and accounts that break the rules.')} style={[styles.chip, chip]}><Text style={[styles.chipText, { color: text }]}>{label}</Text></Pressable>)}</View>
      </> : <Text style={[styles.small, { color: secondary }]}>{reportNote}</Text>}
      <Pressable accessibilityRole="button" onPress={() => setConfirming(true)} style={styles.label}>
        <Ionicons name={blockId ? 'ban-outline' : 'eye-off-outline'} size={15} color={colors.danger} />
        <Text style={[styles.copy, { color: colors.danger, fontWeight: '600' }]}>{blockId ? `Block ${who}` : `Hide ${who}`}</Text>
      </Pressable>
    </>}
  </View>;
}

const styles = StyleSheet.create({
  panel: { gap: 10, padding: 14, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 15, fontWeight: '700' },
  label: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 },
  copy: { fontSize: 14, lineHeight: 20 },
  small: { fontSize: 12, lineHeight: 17 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 32, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 16, borderWidth: 1 },
  chipText: { fontSize: 13, fontWeight: '600' },
});

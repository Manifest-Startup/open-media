import Ionicons from './Icon';
import { useEffect, useState } from 'react';
import { useThemedStyles } from './useThemedStyles';
import { Linking, Pressable, StyleSheet, Switch, View } from 'react-native';
import { Text, TextInput } from './Text';

import { listMailAccounts } from '../connectors/mailApiConnector';
import { ConnectionProduct, connectionAbilities, connectionProducts } from '../domain/connectionDirectory';
import { DestinationId } from '../domain/crossPosting';
import { ThemeColors } from '../theme';
import { useOpenMediaTheme } from '../themeContext';
import { bridgeLoginSummary, ChatBridgeFlow, ChatBridges, useChatBridges } from './chatBridges';
import { CrossPostNetworkState, useCrossPosting } from './useCrossPosting';
import { NetworkMark } from './NetworkMark';
import { Loader } from './Loader';
import { lazyComponent } from './lazyComponent';

// The QR encoder loads only when an approval code is on screen.
const QrGrid = lazyComponent(() => import('./QrGrid').then((module) => module.QrGrid), 'none');

type CrossPosting = ReturnType<typeof useCrossPosting>;
type State = 'connected' | 'ready' | 'soon' | 'unavailable' | 'unchecked';

/**
 * Settings → Connections: every product Open Media connects to, once (ADR 0048). A row is one
 * product, whatever it does: Instagram's posting and its chats share a row. Connected products come
 * first, then the ones ready to connect; the rest wait quietly at the bottom as faded marks.
 */
export function ConnectionsSettings({ onOpenEmail }: { onOpenEmail: () => void }) {
  const styles = useThemedStyles(createStyles);
  const crossPosting = useCrossPosting();
  const bridges = useChatBridges();
  const { prepareConnect } = crossPosting;
  const [mailboxes, setMailboxes] = useState<number>();
  useEffect(() => {
    let active = true;
    listMailAccounts().then((accounts) => { if (active) setMailboxes(accounts.length); }).catch(() => { if (active) setMailboxes(0); });
    return () => { active = false; };
  }, []);
  // Connect buttons are on screen: load what they need now, so a tap opens the network right away.
  const unconnected = crossPosting.loaded ? crossPosting.networks.filter((item) => !item.account && item.availability.available).map((item) => item.network).join(',') : '';
  useEffect(() => { for (const network of unconnected.split(',').filter(Boolean)) prepareConnect(network as DestinationId); }, [unconnected, prepareConnect]);

  const posting = new Map<string, CrossPostNetworkState>(crossPosting.networks.map((item) => [item.network, item]));
  const stateOf = (product: ConnectionProduct): State => {
    const post = product.post ? posting.get(product.post) : undefined;
    const chat = product.chat ? bridges.status(product.chat) : undefined;
    if (post?.account || chat?.logins.length) return 'connected';
    if (product.unavailable) return 'unavailable';
    // Chat status failed to load: don't call a chat app "coming soon" when we simply couldn't check.
    if (bridges.loadError && product.chat && !post) return 'unchecked';
    if (chat || (post && (post.availability.available || post.availability.setup === 'device'))) return 'ready';
    return 'soon';
  };
  const grouped = (state: State) => connectionProducts.filter((product) => stateOf(product) === state);
  const connected = grouped('connected');
  const ready = grouped('ready');
  const soon = grouped('soon');
  const unavailable = grouped('unavailable');
  const unchecked = grouped('unchecked');
  const email = <EmailRow key="email" count={mailboxes} onPress={onOpenEmail} />;
  const row = (product: ConnectionProduct) => <ProductRow key={product.id} product={product} crossPosting={crossPosting} bridges={bridges} post={product.post ? posting.get(product.post) : undefined} />;

  return <View>
    <Text style={styles.intro}>Connect once. Your posts go to every network you turn on, and chats and email arrive in Messages. Open Media never asks for your main password, seed phrase or secret key.</Text>
    {connected.length || mailboxes ? <><Text style={styles.group}>Connected</Text>{mailboxes ? email : null}{connected.map(row)}</> : null}
    <Text style={styles.group}>Ready to connect</Text>
    {mailboxes ? null : email}
    {ready.map(row)}
    {unchecked.length ? <Line error text={`Couldn’t check ${listNames(unchecked.map((product) => product.name))} chats right now. ${bridges.loadError}`} link="Try again" label="Check chat connections again" onPress={() => { bridges.retry(); }} /> : null}
    {soon.length ? <View style={styles.soon}>
      <Text style={[styles.group, styles.groupInline]}>Coming soon</Text>
      <View style={styles.marks}>{soon.map((product) => <View key={product.id} accessible accessibilityLabel={`${product.name}: coming soon`} style={styles.markItem}><NetworkMark id={product.id} name={product.name} size={36} muted /><Text numberOfLines={2} style={styles.markName}>{product.name}</Text></View>)}</View>
      <Text style={styles.hint}>Each turns on here by itself once its network approves Open Media{bridges.loaded && !bridges.loadError && !bridges.status('whatsapp') ? ' or its chat bridge is running' : ''}. Nothing to do until then.</Text>
    </View> : null}
    {unavailable.length ? <Text style={styles.footnote}>{listNames(unavailable.map((product) => product.name))} can’t be connected: they offer no way in.</Text> : null}
  </View>;
}

function EmailRow({ count, onPress }: { count?: number; onPress: () => void }) {
  const { colors } = useOpenMediaTheme(); const styles = useThemedStyles(createStyles);
  return <Pressable accessibilityRole="button" accessibilityLabel="Email" onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
    <View style={styles.rowTop}>
      <NetworkMark id="mail-import" name="Email" />
      <View style={styles.copy}>
        <Text style={styles.name}>Email</Text>
        <Text numberOfLines={2} style={styles.detail}>{count ? `${count} ${count === 1 ? 'mailbox' : 'mailboxes'} in Messages` : 'Gmail, Outlook, iCloud or any IMAP mailbox'}</Text>
      </View>
      {count === undefined ? <Loader color={colors.text} /> : <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />}
    </View>
  </Pressable>;
}

function ProductRow({ product, post, crossPosting, bridges }: { product: ConnectionProduct; post?: CrossPostNetworkState; crossPosting: CrossPosting; bridges: ChatBridges }) {
  const { colors } = useOpenMediaTheme(); const styles = useThemedStyles(createStyles);
  const chat = product.chat ? bridges.status(product.chat) : undefined;
  const chatConnected = Boolean(chat?.logins.length);
  const name = product.name;
  const included = post ? !crossPosting.preferences.excludedByDefault.includes(post.network) : false;
  const canPost = Boolean(post && !post.account && post.availability.available);
  const flowHere = bridges.flow?.network === product.chat;
  const startChats = () => product.chat && bridges.consent(product.chat, name);
  const detail = post?.account
    ? `Posting as ${post.account.handle}`
    : chatConnected ? bridgeLoginSummary(chat!)
      : post && !post.availability.available && post.availability.setup === 'device' && !chat ? post.availability.reason
        : [chat || !product.post ? connectionAbilities(product) : 'Posts', about[product.post ?? '']].filter(Boolean).join(' · ');

  // One action on the right: the switch for a connected network, or Connect for what comes first.
  const action = post?.busy ? <Loader color={colors.text} />
    : post?.account ? <Switch accessibilityLabel={`Include ${name} in every post by default`} value={included} onValueChange={(value) => crossPosting.setIncludedByDefault(post.network, value)} trackColor={{ false: colors.border, true: colors.text }} thumbColor={colors.surface} {...({ activeThumbColor: colors.surface } as object)} />
      : canPost ? <ConnectButton label={`Connect ${name}`} onPress={() => crossPosting.connect(post!.network)} />
        : chat && !chatConnected && !flowHere ? <ConnectButton label={`Connect ${name} chats`} disabled={Boolean(bridges.flow)} onPress={startChats} />
          : null;

  return <View style={styles.row}>
    <View style={styles.rowTop}>
      <NetworkMark id={product.id} name={name} />
      <View style={styles.copy}>
        <Text style={styles.name}>{name}</Text>
        <Text numberOfLines={3} style={styles.detail}>{detail}</Text>
      </View>
      {action}
    </View>
    {post?.account ? <Line text={`${included ? 'Every post goes here too.' : 'Only when you pick it for a post.'} ${post.revokeHint ?? ''}`.trim()} link="Disconnect" label={`Disconnect ${name}`} onPress={() => crossPosting.disconnect(post.network)} /> : null}
    {product.chat && chat && (post?.account || canPost) ? chatConnected
      ? (post?.account ? <Line text={`Chats: ${bridgeLoginSummary(chat).toLowerCase()}`} link={bridges.confirmDisconnect === chat.id ? 'Disconnect chats now' : 'Disconnect chats'} label={`Disconnect ${name} chats`} onPress={() => bridges.confirmDisconnect === chat.id ? bridges.disconnect(chat.id, chat.logins[0].id) : bridges.setConfirmDisconnect(chat.id)} /> : null)
      : flowHere ? null : <Line text="Chats can join Messages too." link="Connect chats" label={`Connect ${name} chats`} disabled={Boolean(bridges.flow)} onPress={startChats} />
      : null}
    {!post?.account && chatConnected ? <Line text={bridges.confirmDisconnect === chat!.id ? `Open Media removes the linked device and its copy of these chats. Your ${name} account itself is not changed.` : 'Chats arrive in Messages.'} link={bridges.confirmDisconnect === chat!.id ? 'Disconnect now' : 'Disconnect'} label={`Disconnect ${name} chats`} onPress={() => bridges.confirmDisconnect === chat!.id ? bridges.disconnect(chat!.id, chat!.logins[0].id) : bridges.setConfirmDisconnect(chat!.id)} /> : null}
    {post?.textRequest ? <TextRequestCard key={post.textRequest.title} request={post.textRequest} onSubmit={(value) => crossPosting.submitText(post.network, value)} onCancel={() => crossPosting.cancelConnect(post.network)} /> : null}
    {post?.approval ? <View accessibilityLiveRegion="polite" style={styles.approval}>
      <Text style={styles.name}>{post.approval.title}</Text>
      <Text style={styles.detail}>{post.approval.message}</Text>
      {post.approval.qrCode ? <QrGrid value={post.approval.url} label={`QR code to approve Open Media in ${name}`} /> : null}
      <View style={styles.rowTop}>
        <Pressable accessibilityRole="link" onPress={() => { Linking.openURL(post.approval!.url).catch(() => undefined); }} style={[styles.button, styles.primary]}><Text style={[styles.buttonText, styles.primaryText]}>Open {name}</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={() => crossPosting.cancelConnect(post.network)} style={styles.button}><Text style={styles.buttonText}>Cancel</Text></Pressable>
      </View>
      <Text style={styles.hint}>Waiting for approval…</Text>
    </View> : null}
    {flowHere ? <ChatBridgeFlow bridges={bridges} /> : null}
    {post?.error ? <Text accessibilityLiveRegion="assertive" style={styles.error}>{post.error}</Text> : null}
  </View>;
}

function ConnectButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const styles = useThemedStyles(createStyles);
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={[styles.button, styles.primary, disabled && styles.disabled]}><Text style={[styles.buttonText, styles.primaryText]}>Connect</Text></Pressable>;
}

/** A quiet line under a row: what it does now, and one link to change it. */
function Line({ text, link, label, onPress, disabled, error }: { text: string; link: string; label: string; onPress: () => void; disabled?: boolean; error?: boolean }) {
  const styles = useThemedStyles(createStyles);
  return <View style={styles.line}>
    <Text accessibilityLiveRegion={error ? 'assertive' : undefined} style={error ? styles.error : styles.hint}>{text}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: Boolean(disabled) }} disabled={disabled} onPress={onPress} hitSlop={8}><Text style={[styles.link, disabled && styles.disabled]}>{link}</Text></Pressable>
  </View>;
}

/** One line on what connecting asks for, so nobody is surprised by the next step. */
const about: Partial<Record<string, string>> = {
  bluesky: 'with an app password', mastodon: 'any server, like mastodon.social', nostr: 'approve with your signer app or extension',
  farcaster: 'approve in the Farcaster app', lens: 'approve with your wallet', hive: 'approve with Hive Keychain', deso: 'approve with DeSo Identity',
  x: 'sign in with X', threads: 'sign in with Threads', instagram: 'professional accounts', facebook: 'to a Page you manage',
};

function listNames(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function TextRequestCard({ request, onSubmit, onCancel }: { request: { title: string; message: string; placeholder: string; secret?: boolean }; onSubmit: (value: string) => void; onCancel: () => void }) {
  const { colors } = useOpenMediaTheme(); const styles = useThemedStyles(createStyles);
  const [value, setValue] = useState('');
  return <View style={styles.approval}>
    <Text style={styles.name}>{request.title}</Text>
    <Text style={styles.detail}>{request.message}</Text>
    <TextInput accessibilityLabel={request.title} secureTextEntry={request.secret} dictation={request.secret ? false : undefined} autoFocus autoCapitalize="none" autoCorrect={false} value={value} onChangeText={setValue} placeholder={request.placeholder} placeholderTextColor={colors.textTertiary} onSubmitEditing={() => value.trim() && onSubmit(value)} returnKeyType="go" style={styles.input} />
    <View style={styles.rowTop}>
      <Pressable accessibilityRole="button" disabled={!value.trim()} onPress={() => onSubmit(value)} style={[styles.button, styles.primary, !value.trim() && styles.disabled]}><Text style={[styles.buttonText, styles.primaryText]}>Continue</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={onCancel} style={styles.button}><Text style={styles.buttonText}>Cancel</Text></Pressable>
    </View>
  </View>;
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  intro: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4, color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  group: { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 6, color: colors.textTertiary, fontSize: 11, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase' },
  groupInline: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0 },
  row: { gap: 8, paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  pressed: { opacity: 0.6 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  copy: { flex: 1 },
  name: { color: colors.text, fontSize: 15, fontWeight: '600', letterSpacing: -0.1 },
  detail: { marginTop: 2, color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingLeft: 48 },
  hint: { flex: 1, color: colors.textTertiary, fontSize: 12, lineHeight: 17 },
  link: { color: colors.textSecondary, fontSize: 12, fontWeight: '600', textDecorationLine: 'underline' },
  soon: { gap: 12, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  marks: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 12 },
  markItem: { width: 62, alignItems: 'center', gap: 6 },
  markName: { maxWidth: 62, color: colors.textTertiary, fontSize: 11, lineHeight: 14, fontWeight: '500', textAlign: 'center' },
  footnote: { paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, color: colors.textTertiary, fontSize: 12, lineHeight: 17 },
  error: { color: colors.danger, fontSize: 12, lineHeight: 16 },
  approval: { gap: 10, padding: 14, borderRadius: 14, backgroundColor: colors.chrome },
  input: { minHeight: 44, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, color: colors.text, backgroundColor: colors.surface, fontSize: 16, letterSpacing: 0, paddingVertical: 0, outlineStyle: 'none' } as object,
  disabled: { opacity: 0.4 },
  button: { minHeight: 34, paddingHorizontal: 16, justifyContent: 'center', borderRadius: 17, borderWidth: 1, borderColor: colors.border },
  buttonText: { color: colors.text, fontSize: 13, fontWeight: '600' },
  primary: { backgroundColor: colors.text, borderColor: colors.text },
  primaryText: { color: colors.surface },
}); }

# Bluesky compliance report

| | |
|---|---|
| **Connection** | Bluesky (AT Protocol): reading newest public posts into Feed, and posting, replying, liking and reposting as the person when they connect their account |
| **How it connects** | Reading: Bluesky's public AppView `https://api.bsky.app/xrpc` (`app.bsky.feed.searchPosts`, `app.bsky.feed.getAuthorFeed`), no account, from the person's device. Posting: an app password the person creates, exchanged with `com.atproto.server.createSession` on the person's own PDS (resolved from their DID document); records written with `com.atproto.repo.createRecord`; `deleteSession` on disconnect |
| **Developer app** | None (open protocol). No OAuth client metadata is published today. |
| **Secrets** | None on the server. The app password is used once and never stored. |
| **Status** | Built: reading on; posting available to anyone who connects (ADR 0033) |
| **Last reviewed** | 2026-12-10 by Claude Code for the owner |
| **Next review** | 2027-06-08, or sooner if Bluesky changes its Developer Guidelines, terms, rate limits or deprecates app passwords |
| **Related ADRs** | [0033](../adrs/0033-every-social-network-bluesky-mastodon-nostr-and-official-oauth.md) |

## Summary

Reading and posting meet Bluesky's Developer Guidelines on spam, deletion of the person's own content in Open Media, and rate limits, and the server keeps no Bluesky data. Two gaps need code. People can't report or block Bluesky posts and authors shown in Feed, which the Guidelines require of apps with social features (BS-03). Copies posted to Bluesky aren't deleted when the person deletes the Open Media post (BS-04). Open Media also still uses app passwords, which Bluesky asks new projects to replace with OAuth (BS-10), and reads from `api.bsky.app` where Bluesky asks public web apps to use `public.api.bsky.app` (BS-12). Bluesky asks for a monitored public contact email; Open Media publishes only a security address (BS-05). The session on the web is now encrypted like the closed networks' tokens (BS-07); it isn't yet tied to the Open Media account that made it (G-07).

## What Open Media accesses and keeps

| Data | Why | Where it lives | How long | How it is deleted |
|---|---|---|---|---|
| The connected Bluesky account's handle and profile link, and whether new posts go there by default | So the person's own agents can see which networks they connected (ADR 0048). Never a key, token or password. | `network_connections` on Open Media's server, readable only by the person (row-level security) | Until they disconnect Bluesky or delete their account | Deleted on disconnect; deleted with the account |
| Actions the person's agents queued for Bluesky (a post's text to cross-post, or the Bluesky post to like, reshare or reply to, and the result) | So the person's Open Media app can sign them with the key on their device (ADR 0048); the server cannot sign anything | `network_actions` on Open Media's server, readable only by the person | Kept with the account so the person and their agents can see what was done; pending ones expire unrun after 7 days | Deleted with the account; included in the data export |
| Public posts, author names and avatars from Bluesky's AppView | To show Bluesky in Feed and search | In memory on the person's device while the feed is open; never sent to or stored on Open Media's server | Until the app reloads | Not stored; each load reads the current state, so posts deleted on Bluesky disappear |
| App password | Exchanged once for a session | Typed by the person, sent only to their PDS, never stored | One request | Not stored. The person can delete it in Bluesky at any time. |
| Session tokens (`accessJwt`, `refreshJwt`), DID, handle, PDS address | To post, reply, like and repost as the person | The person's device: Keychain/Keystore on phones; on the web, encrypted (AES-GCM, non-extractable key in IndexedDB) | Until the person disconnects, signs out or deletes their account | Disconnect ends the session on the PDS (`deleteSession`) and removes it from the device; sign-out and account deletion remove it from the device |
| IDs of posts shared to Bluesky (`at://` URI and CID) | Links "View on Bluesky" and avoids posting twice | The device's cross-post record | Last 300 posts | Sign-out and account deletion clear it |
| DMs, follows, private data | Not accessed | — | — | — |

## Requirements matrix

Sources are listed with IDs (S1…) under Sources. All were read on 2026-12-08.

| ID | Requirement | Source | How Open Media complies | Evidence | Status |
|---|---|---|---|---|---|
| BS-01 | Don't spam: no automated or bulk interactions, including likes, replies or follows, and no automated follower growth | S1 §1; S3 | Posts, replies, likes and reposts happen only from the person's own tap. Nothing is scheduled. Agents can't reach Bluesky: the session is only on the device. Open Media never follows anyone on Bluesky. | `src/ui/OpenMediaFeed.tsx:263`; `src/connectors/publishing/bluesky.ts:111-131` | Complies |
| BS-02 | Don't bypass rate limits (5,000 points an hour and 35,000 a day per account, create = 3 points; `createSession` 30 per 5 minutes) | S3; S4 | `RateLimitExceeded` becomes a plain message and isn't retried. Sessions are created only when the person connects. Feed reads are 30 posts per page, on scroll. | `bluesky.ts:39`, `:99`; `src/connectors/openNetworkFeeds.ts:36-41` | Complies |
| BS-03 | Apps with social features must let people report illegal content, block forbidden content, and block abusive users | S1 §2, §4 | Bluesky's moderation and self-labels (spam, `!hide`, `!warn`, porn, sexual, nudity, graphic media, gore) are hidden from Feed. Report and block exist only for Open Media's own posts: the post menu is limited to native posts, so a Bluesky post or author can't be reported or blocked in Open Media. | `src/domain/openNetworkPosts.ts:39-40`, `:51-52`; `src/ui/OpenMediaFeed.tsx:394` | Gap (G-02) |
| BS-04 | Services must have a way to delete content a person asks to delete | S1 §3 | Open Media posts can be deleted. The Bluesky copy isn't deleted with it: `removeCopy` is built only for Farcaster. The person can delete it on Bluesky. | `src/data/crossPostService.ts:92-111`; `src/connectors/publishing/types.ts:73` | Partial (G-03) |
| BS-05 | Public, current contact information, including a regularly monitored email address | S1 §5 | `/contact` lists GitHub issues and private security reports; `security@openmedia.site` is published for security only | `services/mail-sync/src/agentSite.ts:443-464`, `:586` | Partial (G-04) |
| BS-06 | Keep records of reports and responses; Bluesky may ask for them | S1 §7 | Reports on Open Media posts are stored by `open_media_report_post`. There are no Bluesky reports to keep until G-02 is built. | `src/data/postService.ts:106-109` | Partial (with G-02) |
| BS-07 | Reasonable security measures against unauthorised access to end-user information | S1 §6 | Phones: Keychain/Keystore. Web: encrypted with AES-GCM under a non-extractable key kept in IndexedDB, through `networkSecretStorage()`, the same store as the closed networks; a plain copy saved before this change is sealed the first time it is read. Sessions are cleared on sign-out and account deletion. Unlike the closed networks, the session isn't tied to the Open Media account that made it (G-07). | `src/connectors/publishing/bluesky.ts:1` (import), `:15-23`; `src/auth/networkSecretStorage.ts:53-63`; `src/domain/secretSealing.ts:33-53` (plain copies sealed: `:39-42`); test `src/domain/secretSealing.test.ts`; `src/auth/supabase.ts:90-106` | Complies (fixed 2026-12-08; owner check: G-07) |
| BS-08 | Don't impersonate; respect Bluesky's Terms and Community Guidelines | S2; S3 | Posts are signed in the person's own account, never as Open Media. Feed shows each post's author, network and a "why" line, and links to the source. Accounts without a display name and avatar are left out of Feed. | `src/domain/openNetworkPosts.ts:48-56`; `openNetworkFeeds.ts:40` | Complies |
| BS-09 | Post text is at most 300 graphemes and 3,000 bytes | S6 | Checked against 300 graphemes before posting, with a plain message; 300 graphemes stays under 3,000 bytes in practice | `src/domain/crossPosting.ts:85`, `:159` | Complies |
| BS-10 | OAuth replaces app passwords; new projects should stop using app passwords. OAuth clients publish client metadata and use PAR and DPoP. | S5 | Open Media uses app passwords. The prompt tells people to create one, not to use their main password, and how to delete it. | `bluesky.ts:5-10`, `:93-103` | Partial (G-05) |
| BS-11 | Honour deletions and the current state of content | S1 §3; S2 §3.6 | Feed reads live from the AppView each time and caches nothing, so posts deleted on Bluesky stop appearing | `openNetworkFeeds.ts:18-54` | Complies |
| BS-12 | Use `public.api.bsky.app` for public web use | S4 | Reads go to `api.bsky.app` | `openNetworkFeeds.ts:34` | Partial (G-06) |
| BS-13 | Don't imply endorsement by Bluesky; no brand grant exists | S2 §15 | Bluesky is shown as a plain lettermark "b", not Bluesky's butterfly, and wording is factual | `src/ui/NetworkMark.tsx:26-28` | Complies |
| BS-14 | People can withdraw access | S5 | Disconnect deletes the session on the PDS and on the device; the hint says how to delete the app password in Bluesky | `bluesky.ts:84`, `:105-109` | Complies |

## Gaps and remediation

| ID | Gap | Fix | Owner | Due | Done |
|---|---|---|---|---|---|
| G-01 | Bluesky session in plain browser storage on the web (BS-07) | **Code.** Store it through `networkSecretStorage()` with an `owner` check, as `oauthNetwork.ts` does; same change for Mastodon and Nostr | Engineering | 2026-12-31 | Fixed 2026-12-08 (encrypted store); the owner check moved to G-07 |
| G-02 | No report or block for Bluesky posts and authors in Feed (BS-03, BS-06) | **Code.** Show Report and Block for network posts. Store the report in Open Media and hide the post and author for the reporter; when the person is connected, also send the report to Bluesky with `com.atproto.moderation.createReport` | Engineering | 2027-01-31 | |
| G-03 | Bluesky copy not deleted with the Open Media post (BS-04) | **Code.** Implement `removeCopy` for Bluesky with `com.atproto.repo.deleteRecord` on the stored URI | Engineering | 2027-01-31 | |
| G-04 | No monitored general contact email (BS-05) | Publish a monitored address (for example `hello@openmedia.site`) on `/contact` | Owner | 2026-12-31 | |
| G-05 | Uses app passwords (BS-10) | Move to AT Protocol OAuth: publish client metadata at `https://openmedia.site/oauth/bluesky-client-metadata.json`, use PAR, PKCE and DPoP (ES256), scope `atproto transition:generic`; keep app passwords as a fallback until OAuth is proven | Engineering | 2027-03-31 | |
| G-06 | Reads from `api.bsky.app` (BS-12) | Change `blueskyAppView` to `https://public.api.bsky.app/xrpc` and the handle lookup in `bluesky.ts:47` | Engineering | 2026-12-31 | |
| G-07 | Connection isn't tied to the Open Media account that made it (BS-07) | **Code.** Save the Open Media user ID with the session and drop it on load when another account is signed in, as `oauthNetwork.ts` does (same change as Mastodon G-06 and Nostr G-06). Sign-out already clears it, so this only matters when a device switches accounts without signing out. | Engineering | 2027-01-31 | |

## Answers to common questions

**What Bluesky data does Open Media read?** Public posts and public profile details (name, avatar) from Bluesky's public AppView, read live on the person's device. Nothing is stored on Open Media's server. (BS-11)

**Does Open Media store Bluesky passwords?** No. The app password is sent once to the person's own Bluesky server to start a session and is never stored. Only the session stays on their device. (BS-07, BS-10)

**Does Open Media post or like without the person?** No. Posts, replies, likes and reposts happen only when the person taps. Agents and schedules can't act on Bluesky. (BS-01)

**How does a person disconnect?** Disconnect in Settings → Cross-posting ends the session on their Bluesky server and removes it from the device. They can also delete the app password in Bluesky → Settings → Privacy and security → App passwords. (BS-14)

**How does Open Media handle moderation?** Bluesky's moderation labels hide matching posts from Feed. Reporting and blocking Bluesky authors inside Open Media is being built (G-02). (BS-03)

## Sources

| ID | Source | Read |
|---|---|---|
| S1 | Bluesky Developer Guidelines, https://docs.bsky.app/docs/support/developer-guidelines (source: github.com/bluesky-social/bsky-docs, `docs/support/developer-guidelines.md`) | 2026-12-08 |
| S2 | Bluesky Terms of Service (updated 2025-08-14), https://bsky.social/about/support/tos | 2026-12-08 |
| S3 | Bluesky Community Guidelines (updated 2025-09-19), https://bsky.social/about/support/community-guidelines | 2026-12-08 |
| S4 | Rate limits, https://docs.bsky.app/docs/advanced-guides/rate-limits | 2026-12-08 |
| S5 | OAuth client guide, https://docs.bsky.app/docs/advanced-guides/oauth-client, and "OAuth for AT Protocol" (2024-09-25), https://docs.bsky.app/blog/oauth-atproto | 2026-12-08 |
| S6 | `app.bsky.feed.post` lexicon, https://github.com/bluesky-social/atproto/blob/main/lexicons/app/bsky/feed/post.json | 2026-12-08 |

## Change log

| Date | Change |
|---|---|
| 2026-12-08 | Report created. Found G-01 to G-06. |
| 2026-12-08 | Session moved to `networkSecretStorage()`: encrypted on the web, old plain copies sealed on first read (G-01 fixed). The per-account owner check is still missing (new G-07). |
| 2026-12-10 | Agents can reach Bluesky through the person's device (ADR 0048): the server now keeps the connected handle and profile link and the actions agents queue, never a key; the person's app signs each action. Rows added to *What Open Media accesses and keeps*. |

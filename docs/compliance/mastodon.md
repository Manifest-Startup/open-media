# Mastodon compliance report

| | |
|---|---|
| **Connection** | Mastodon and other servers that speak Mastodon's API (ActivityPub): reading newest public posts into Feed, and posting, replying, favouriting and boosting as the person when they connect their account |
| **How it connects** | Reading: the public timeline of `mas.to` (`/api/v1/timelines/public`), hashtag timelines, and an account's public statuses on its own server, with no account, from the person's device. Posting: Open Media registers itself on the person's server (`POST /api/v1/apps`), then OAuth 2.0 authorization code with PKCE (S256); scopes `read:accounts read:search write:statuses write:favourites`; `POST /api/v1/statuses` with an `Idempotency-Key`; `POST /oauth/revoke` on disconnect |
| **Developer app** | None centrally. One app registration per server and device, named "Open Media" with website `https://openmedia.site`, created automatically on the person's server |
| **Secrets** | None on the server. Each registration's client ID and secret are kept on the device that made it. |
| **Status** | Built: reading on; posting available to anyone who connects (ADR 0033) |
| **Last reviewed** | 2026-12-10 by Claude Code for the owner |
| **Next review** | 2027-06-08, or sooner if Mastodon changes its API, OAuth or trademark policy |
| **Related ADRs** | [0033](../adrs/0033-every-social-network-bluesky-mastodon-nostr-and-official-oauth.md) |

## Summary

Mastodon has no central rules for apps: each server sets its own, and the project publishes API docs and a trademark policy. Open Media follows the API's guidance well: narrow scopes, PKCE, token revocation on disconnect, idempotent posting and no server-side storage. The token is now encrypted on the web like the closed networks' tokens (MA-06), though it isn't yet tied to the Open Media account that made it (G-06). Gaps: the length check uses the default 500 characters instead of the person's server's limit and its 23-character link rule (MA-08, code); copies aren't deleted with the Open Media post (MA-10, code); and Mastodon posts in Feed can't be reported or blocked (MA-12, code). The owner should also confirm that `mas.to` is happy to be Open Media's default reading server (MA-13).

## What Open Media accesses and keeps

| Data | Why | Where it lives | How long | How it is deleted |
|---|---|---|---|---|
| The connected Mastodon account's handle and profile link, and whether new posts go there by default | So the person's own agents can see which networks they connected (ADR 0048). Never a key, token or password. | `network_connections` on Open Media's server, readable only by the person (row-level security) | Until they disconnect Mastodon or delete their account | Deleted on disconnect; deleted with the account |
| Actions the person's agents queued for Mastodon (a post's text to cross-post, or the Mastodon post to like, reshare or reply to, and the result) | So the person's Open Media app can sign them with the key on their device (ADR 0048); the server cannot sign anything | `network_actions` on Open Media's server, readable only by the person | Kept with the account so the person and their agents can see what was done; pending ones expire unrun after 7 days | Deleted with the account; included in the data export |
| Public posts from `mas.to`'s public and hashtag timelines, and public posts of accounts people look up | To show Mastodon in Feed, search and profiles | In memory on the person's device; never sent to or stored on Open Media's server | Until the app reloads | Not stored; each load reads the current state, so deleted posts disappear |
| Access token for the person's server | To post, reply, favourite and boost as the person | The person's device: Keychain/Keystore on phones; on the web, encrypted (AES-GCM, non-extractable key in IndexedDB) | Until the person disconnects, signs out or deletes their account | Disconnect revokes it on the server (`/oauth/revoke`) and removes it; sign-out and account deletion remove it from the device |
| Account name (`acct`), server and profile URL | Shows which account is connected | Same as the token | Same as the token | Same as the token |
| App registration (client ID and secret) per server | Reused on reconnect so the server doesn't collect duplicate apps | Device browser or app storage | Until sign-out or account deletion | Sign-out and account deletion clear it |
| IDs of posts shared to Mastodon (ActivityPub URI) | Links "View on Mastodon" and avoids posting twice | The device's cross-post record | Last 300 posts | Sign-out and account deletion clear it |
| Direct messages, followers, notifications | Not accessed | — | — | — |

## Requirements matrix

Sources are listed with IDs (S1…) under Sources. All were read on 2026-12-08.

| ID | Requirement | Source | How Open Media complies | Evidence | Status |
|---|---|---|---|---|---|
| MA-01 | Register the app with the server (`client_name`, `redirect_uris`, `scopes`, `website`) | S1 | Registered once per server and device with Open Media's name and website, and reused | `src/connectors/publishing/mastodon.ts:47-57` | Complies |
| MA-02 | Request the most limited scopes possible | S2 | `read:accounts` (who connected), `read:search` (find a post to reply to on the person's server), `write:statuses` (post, reply, boost), `write:favourites`. No `read:statuses`, `read:notifications`, DMs or account changes. | `mastodon.ts:18` | Complies |
| MA-03 | Use the OAuth flow; PKCE is supported from Mastodon 4.3.0; check `state` | S3 | Authorization code with PKCE S256 and a random `state` checked on return | `mastodon.ts:91-97`; `src/connectors/publishing/oauthWindow.ts` | Complies |
| MA-04 | Let people revoke tokens (`POST /oauth/revoke`) | S3 | Disconnect revokes the token on the server, then removes it from the device. The hint also points to Preferences → Account → Authorized apps. | `mastodon.ts:77`, `:104-112` | Complies |
| MA-05 | Respect rate limits: 300 requests per 5 minutes per account or IP; media uploads 30 per 30 minutes | S4 | Each person's device makes its own requests. Feed pages are 20 posts, loaded on scroll. Posts and replies carry an `Idempotency-Key`, so retries don't double-post. No media is uploaded; videos go as links. | `mastodon.ts:30-45`, `:114-119`; `src/connectors/openNetworkFeeds.ts:64-70` | Complies |
| MA-06 | Keep the person's token safe | S3 (tokens are bearer credentials) | Phones: Keychain/Keystore. Web: encrypted with AES-GCM under a non-extractable key kept in IndexedDB, through `networkSecretStorage()`, the same store as the closed networks; a plain copy saved before this change is sealed the first time it is read. Cleared on sign-out and account deletion. The per-server app registration (Open Media's client ID and secret on that server, not the person's token) stays in plain browser storage. The token isn't tied to the Open Media account that made it (G-06). | `src/connectors/publishing/mastodon.ts:5` (import), `mastodon.ts:23-28`, `:100`; app registrations `:55`; `src/auth/networkSecretStorage.ts:53-63`; `src/domain/secretSealing.ts:33-53` (plain copies sealed: `:39-42`); test `src/domain/secretSealing.test.ts`; `src/auth/supabase.ts:90-106` | Complies (fixed 2026-12-08; owner check: G-06) |
| MA-07 | Follow each server's own rules (`GET /api/v1/instance/rules`) | S5 | Open Media posts only the person's own text, in their own account, on the server they chose, so the server's rules apply to them as with any app. Open Media doesn't show the server's rules. | `mastodon.ts:86-102` | Complies |
| MA-08 | A status's length limit is set per server (`configuration.statuses.max_characters`, default 500), and each link counts as `characters_reserved_per_url` (23) | S6 | Checked against 500 code points with links counted in full. A server with a higher limit is held to 500; a lower one refuses with its own message. | `src/domain/crossPosting.ts:86-87`, `:160` | Partial (G-02) |
| MA-09 | Respect `indexable` and `discoverable` for full-text search and discovery tools | S7 | Mastodon search in Open Media uses only public hashtag timelines, never full-text search. Feed leaves out replies, boosts, bots and posts marked sensitive or with a content warning. | `openNetworkFeeds.ts:86-93`; `src/domain/openNetworkPosts.ts:132` | Complies |
| MA-10 | Honour deletions | S7 (`Delete` activity, streaming `delete`) | Feed reads live and caches nothing, so deleted posts disappear. The person's Mastodon copy isn't deleted when they delete the Open Media post: `removeCopy` exists only for Farcaster. | `openNetworkFeeds.ts:18-26`; `src/data/crossPostService.ts:92-111` | Partial (G-03) |
| MA-11 | Use the Mastodon name and logo only to identify Mastodon, never to suggest affiliation or endorsement; "for" and "compatible with" are allowed | S8 | Mastodon is named only as a network people connect to or read from; no product name includes Mastodon. The glyph is shown in Settings to identify the network. | `src/ui/NetworkMark.tsx:16`; `mastodon.ts:94` | Complies |
| MA-12 | Moderation: people need to report and block | S5 (server rules); good practice | Sensitive, content-warned and bot posts are left out. Report and block exist only for Open Media posts, so a Mastodon post or author can't be reported or blocked in Open Media. | `src/ui/OpenMediaFeed.tsx:394` | Partial (G-04) |
| MA-13 | Reading from a server follows that server's terms | S5 | All anonymous reading uses `mas.to`'s public timeline, which it serves to anyone. Its own terms haven't been checked for app use at Open Media's scale. | `openNetworkFeeds.ts:62` | Unclear (G-05) |
| MA-14 | Accounts entered by hand go only to that server | S1 | Server names are checked, and lookups on a host someone typed don't follow redirects | `openNetworkFeeds.ts:17-26`, `:72-84` | Complies |

## Gaps and remediation

| ID | Gap | Fix | Owner | Due | Done |
|---|---|---|---|---|---|
| G-01 | Token in plain browser storage on the web (MA-06) | **Code.** Store it through `networkSecretStorage()` with an `owner` check (same change as Bluesky G-01 and Nostr G-01) | Engineering | 2026-12-31 | Fixed 2026-12-08 (encrypted store); the owner check moved to G-06 |
| G-02 | Length limit fixed at 500 and links counted in full (MA-08) | **Code.** Read `configuration.statuses` from `/api/v2/instance` when connecting, keep `max_characters` and `characters_reserved_per_url` with the session, and use them in `prepareCrossPost` | Engineering | 2027-01-31 | |
| G-03 | Mastodon copy not deleted with the Open Media post (MA-10) | **Code.** Implement `removeCopy` with `DELETE /api/v1/statuses/:id` (store the local ID when publishing), within the 30-per-30-minutes delete limit | Engineering | 2027-01-31 | |
| G-04 | No report or block for Mastodon posts in Feed (MA-12) | **Code.** Same change as Bluesky G-02; when connected, also report to the person's server with `POST /api/v1/reports` | Engineering | 2027-01-31 | |
| G-05 | `mas.to` terms for app reading not checked (MA-13) | Read `https://mas.to/about` and `/api/v1/instance/rules`, and contact its admins if Open Media's traffic grows; consider rotating between several large servers | Owner | 2026-12-31 | |
| G-06 | Connection isn't tied to the Open Media account that made it (MA-06) | **Code.** Save the Open Media user ID with the session and drop it on load when another account is signed in, as `oauthNetwork.ts` does (same change as Bluesky G-07 and Nostr G-06). Sign-out already clears it, so this only matters when a device switches accounts without signing out. | Engineering | 2027-01-31 | |

## Answers to common questions

**What Mastodon data does Open Media read?** Public posts from a large server's public timeline, public hashtag timelines, and the public posts of accounts people look up, read live on the person's device. Nothing is stored on Open Media's server. (MA-09, MA-10)

**What can Open Media do with my Mastodon account?** Post, reply, favourite and boost when you tap. It can't read your direct messages or notifications or change your account. (MA-02)

**Does Open Media post without me?** No. Every post, reply, favourite and boost is your own tap. Agents and schedules can't act on Mastodon. (MA-05)

**How do I disconnect?** Disconnect in Settings → Cross-posting revokes Open Media's token on your server and removes it from your device. You can also remove it under Preferences → Account → Authorized apps. (MA-04)

## Sources

| ID | Source | Read |
|---|---|---|
| S1 | Apps API, https://docs.joinmastodon.org/methods/apps/#create | 2026-12-08 |
| S2 | OAuth scopes, https://docs.joinmastodon.org/api/oauth-scopes/ | 2026-12-08 |
| S3 | OAuth methods (authorize, token, revoke), https://docs.joinmastodon.org/methods/oauth/ | 2026-12-08 |
| S4 | Rate limits, https://docs.joinmastodon.org/api/rate-limits/ | 2026-12-08 |
| S5 | Instance methods (rules, privacy policy), https://docs.joinmastodon.org/methods/instance/#rules | 2026-12-08 |
| S6 | Instance entity (`max_characters`, `characters_reserved_per_url`), https://docs.joinmastodon.org/entities/Instance/#max_characters | 2026-12-08 |
| S7 | ActivityPub spec (`Delete`, `indexable`, `discoverable`), https://docs.joinmastodon.org/spec/activitypub/; Account entity, https://docs.joinmastodon.org/entities/Account/; streaming, https://docs.joinmastodon.org/methods/streaming/ | 2026-12-08 |
| S8 | Mastodon trademark policy, https://joinmastodon.org/trademark | 2026-12-08 |

## Change log

| Date | Change |
|---|---|
| 2026-12-08 | Report created. Found G-01 to G-05. |
| 2026-12-08 | Token moved to `networkSecretStorage()`: encrypted on the web, old plain copies sealed on first read (G-01 fixed). The per-account owner check is still missing (new G-06). |
| 2026-12-10 | Agents can reach Mastodon through the person's device (ADR 0048): the server now keeps the connected handle and profile link and the actions agents queue, never a key; the person's app signs each action. Rows added to *What Open Media accesses and keeps*. |

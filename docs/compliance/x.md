# X compliance report

| | |
|---|---|
| **Connection** | X: sharing a person's own Open Media posts to their X account (posting only; Open Media never reads X) |
| **How it connects** | OAuth 2.0 authorization code flow with PKCE (S256), confidential client; scopes `tweet.read tweet.write users.read offline.access`; `POST /2/tweets` for posts, `GET /2/users/me` for the account ID and handle; refresh through `POST /2/oauth2/token`; `POST /2/oauth2/revoke` on disconnect |
| **Developer app** | Not created yet. Planned: "Open Media" in the X Developer Console (console.x.com), owned by the owner's X account; redirect `https://api.openmedia.site/v1/social/x/callback` (the API origin the app calls, `scripts/build-web-production.ts:20`) |
| **Secrets** | `X_CLIENT_ID`, `X_CLIENT_SECRET`: to be Cloudflare Worker secrets on `convo-mail-sync`, with the source of truth in Infisical (OpenMedia → Production → `/worker`). Not set today. |
| **Status** | Built, off (no app). `/v1/social/status` → `"x": false`; the app shows "Coming soon". |
| **Last reviewed** | 2026-12-10 by Claude Code for the owner |
| **Next review** | Before X is turned on, then 2027-06-08, or sooner if X changes its terms, pricing or API |
| **Related ADRs** | [0033](../adrs/0033-every-social-network-bluesky-mastodon-nostr-and-official-oauth.md) |

## Summary

The posting design meets X's Developer Policy: every post to X is the person's own tap on Post, with the exact text shown first, and the server keeps no tokens or X content. Two things must be fixed before X is turned on. Posts with a link cost more than 13 times as much under X's pay-per-use pricing, and nothing budgets for it (X-14). The X mark is greyed out while X is off (X-15). The unused `like.write` scope is gone and the approval text matches what Open Media does (X-03), and disconnecting now revokes the token at X (X-10). The owner also has to create the developer app, buy API credit and re-read the Automation rules, which couldn't be opened for this review (X-08).

## What Open Media accesses and keeps

| Data | Why | Where it lives | How long | How it is deleted |
|---|---|---|---|---|
| The connected X account's handle and profile link, and whether new posts go there by default | So the person's own agents can see which networks they connected (ADR 0048). Never a key, token or password. | `network_connections` on Open Media's server, readable only by the person (row-level security) | Until they disconnect X or delete their account | Deleted on disconnect; deleted with the account |
| Actions the person's agents queued for X (a post's text to cross-post, or the X post to like, reshare or reply to, and the result) | So the person's Open Media app can sign them with the key on their device (ADR 0048); the server cannot sign anything | `network_actions` on Open Media's server, readable only by the person | Kept with the account so the person and their agents can see what was done; pending ones expire unrun after 7 days | Deleted with the account; included in the data export |
| X access token (2 hours) and refresh token | To post what the person chooses; the refresh token avoids signing in again every two hours | The person's device only: Keychain/Keystore on phones; on web, encrypted (AES-GCM, non-extractable key in IndexedDB). Passes through the Open Media server for each post and each refresh, and is never stored or logged there. | Until the person disconnects, signs out or deletes their account, or X ends the session | Disconnect, sign-out and account deletion remove it from the device. Disconnect also revokes it at X (`POST /2/oauth2/revoke`, best effort). |
| X user ID, @username and profile link | The handle shows which account is connected; the username builds the link to the new post | Same as the token, in the same record | Same as the token | Same as the token |
| IDs of posts shared to X | Links "View on X" and avoids posting twice | The device's cross-post record | Last 300 posts | Sign-out and account deletion clear it |
| X timeline, followers, DMs, likes, profile details | Not accessed | — | — | — |

## Requirements matrix

Sources are listed with IDs (S1…) under Sources. All were read on 2026-12-08.

| ID | Requirement | Source | How Open Media complies | Evidence | Status |
|---|---|---|---|---|---|
| X-01 | Get express, informed consent before posting or acting for a person. Signing in to your service isn't consent by itself. | S2 ("Consent") | Each post goes to X only when the person taps Post (or Retry) in the composer with X selected. Connecting X doesn't post anything. Agents, MCP and WebMCP can't reach X: the token is only on the device, and the server's publish route needs it in the request. | `src/ui/OpenMediaFeed.tsx:263` (`crossPost` runs from the Post action); `services/mail-sync/src/mailHandler.ts:365-395`; `src/connectors/publishing/oauthNetwork.ts:125-132` | Complies |
| X-02 | Show exactly what will be published | S2 | The person writes the text in the composer and sees it. The only change for X is a link to Open Media's copy of a video, which the composer notes ("X gets a link to the video"). Nothing is added: no hashtags, no "via Open Media". | `src/domain/crossPosting.ts:170-180`; `services/mail-sync/src/socialOAuth.ts:317` (body is `{ text }` only) | Complies |
| X-03 | Ask only for what you use, and describe it accurately | S2 (consent, "clearly identify your service"), S5 | Open Media asks only for `tweet.read tweet.write users.read offline.access`, and the approval text says "Open Media can publish the posts you choose to X. It can’t read your DMs, like, follow or change your account." `interact` refuses every like and reply, which matches. | `services/mail-sync/src/socialOAuth.ts:89`; `src/connectors/publishing/oauthNetwork.ts:19` (`what.x`), `:135-138`; test "X no longer asks to like on the person’s behalf" in `services/mail-sync/src/socialOAuth.test.ts` | Complies (fixed 2026-12-08) |
| X-04 | Don't post bulk, aggressive, spammy or duplicate content; no automated replies unless the original author summoned you | S2, S3, S4 (changelog 2026-02-23) | One post per tap, to one X account. No scheduling, no automatic retries, no replies or mentions sent by Open Media. A post isn't sent twice: the device's cross-post record skips networks that already have it. | `src/data/crossPostService.ts:52-60`; `oauthNetwork.ts:135-138` | Complies |
| X-05 | Clearly identify your service, and have a privacy policy shown before sign-up that says what you collect and how it is used and shared | S2 | The approval prompt names Open Media and says what it can do. The privacy page's "Sharing to other networks" section covers X: the token, name and account ID stay on the device, the server passes posts through and stores nothing, and how to disconnect. | `oauthNetwork.ts:96`; `services/mail-sync/src/agentSite.ts:485-492` (`/privacy`) | Complies |
| X-06 | Keep tokens and credentials confidential; never give them to a third party | S1 §III.G | Client secret: Worker secret only, sent only to X's token endpoint with Basic auth. Person's token: Keychain/Keystore on phones, AES-GCM in the browser, tied to the Open Media user who connected it, removed on sign-out. | `socialOAuth.ts:147`, `:175`, `:214`, `:247`; `src/auth/networkSecretStorage.ts:9-17`; `oauthNetwork.ts:66-75`; `src/auth/supabase.ts:90-106` | Complies |
| X-07 | Don't exceed or work around rate limits. `POST /2/tweets`: 100 per 15 minutes per user, 10,000 per 24 hours per app | S1 §III.D, S2, S6 | A 429 from X becomes "X is limiting posts right now. Try again later." and is never retried. The Worker allows 10 sends per minute per Open Media user. | `socialOAuth.ts:137`; `mailHandler.ts:391`; `services/mail-sync/wrangler.jsonc` (`MAIL_SEND_RATE_LIMITER`, 10 per 60 s) | Complies |
| X-08 | Follow the X Automation rules | S1 §II.C.6, S3 | Nothing is automated: see X-01 and X-04. The Automation rules page returned 403 to the reviewer, so this row rests on search summaries of it. | — | Unclear (G-05) |
| X-09 | If you store X content, keep it current and delete it within 24 hours when it is deleted on X or X asks | S1 §IV.B, S2 | Open Media stores no X content, only the IDs of the person's own posts, on their device, to link to them | `src/data/crossPostService.ts:7-8` | Complies |
| X-10 | Let people withdraw access; a public or confidential client can revoke a token with `POST /2/oauth2/revoke` | S7, S2 | Disconnect first calls the Worker's `POST /v1/social/x/revoke`, which revokes the refresh token (or the access token if there is none) at `POST https://api.x.com/2/oauth2/revoke` with Basic auth (best effort), then removes the token from the device. The prompt says so and where to check on X. Sign-out and account deletion remove the token from the device but don't call X. | `oauthNetwork.ts:27`, `:115-122`; `services/mail-sync/src/socialOAuth.ts:243-256` (`revokeSocial`); `services/mail-sync/src/mailHandler.ts:387-389`; test "disconnecting revokes at X and Facebook" | Complies (fixed 2026-12-08) |
| X-11 | OAuth 2.0 with PKCE; codes expire after 30 seconds; access tokens last two hours; `offline.access` gives a refresh token | S5 | PKCE S256 with a 32-byte verifier made on the device; `state` is random and checked. The server refreshes tokens that expire within a minute and returns the new pair to the device, which stores it. | `oauthNetwork.ts:92-111`, `:131`; `socialOAuth.ts:75-89`, `:209-216`; `mailHandler.ts:393`; tests `services/mail-sync/src/socialOAuth.test.ts` ("authorize URLs use the server callback and PKCE for X", "X code exchange returns the device session") | Complies |
| X-12 | Post text is at most 280 characters (weighted) unless the account has X Premium | S6 | Text is checked before posting with X's weighting (links count 23, CJK and emoji count 2), with a plain message. Premium accounts are still held to 280. | `src/domain/crossPosting.ts:89`, `:99-107`, `:177-179` | Complies |
| X-13 | Don't use X content for ads targeting off X, or match X users to off-X identities without opt-in | S1 §III.A, S2 | Open Media reads nothing from X, and the account ID is used only to post | `socialOAuth.ts:173-177` | Complies |
| X-14 | Pay for API use. The X API is pay-per-use: "Post: Create" costs $0.015 per request and "Post: Create (with URL)" costs $0.20 | S4, S8 | No developer app or credit yet. Every post with a link or a video link would cost $0.20, and there is no budget or per-person cap beyond the rate limiter. | — | Gap (G-03) |
| X-15 | Use the X logo unaltered, in black or white, only to identify X, without implying endorsement | S2, S9 | The X glyph is drawn in black or white, but it is greyed out (`textTertiary`) while X is off. The wording is factual ("Coming soon: Open Media's X app is waiting for X's approval"). The brand guide returned 403, so this rests on search summaries. | `src/ui/NetworkMark.tsx:24`, `:36`; `oauthNetwork.ts:84` | Gap (G-04) |
| X-16 | Delete all licensed material when the agreement ends | S1 §VII.I | Nothing is stored on the server. Turning X off means removing the two Worker secrets; tokens on devices stop working when X ends the app. | `socialOAuth.ts:54-57`, `:60-62` | Complies |

## Gaps and remediation

| ID | Gap | Fix | Owner | Due | Done |
|---|---|---|---|---|---|
| G-01 | Asks for `like.write` and says "post and like", but never likes (X-03) | Remove `like.write` from the scope list at `socialOAuth.ts:89` and change `what.x` at `oauthNetwork.ts:19` to "Open Media can post the posts you choose to X. It can't read your DMs or change your account." Update the test that checks the authorize URL. | Engineering | Before X is turned on | Fixed 2026-12-08 |
| G-02 | Disconnect doesn't revoke at X (X-10) | Add `POST /v1/social/x/revoke` on the Worker that calls `https://api.x.com/2/oauth2/revoke` with Basic auth and the refresh token, and call it from `disconnect()` before removing the token. Do the same on sign-out where possible. | Engineering | Before X is turned on | Fixed 2026-12-08 for Disconnect. Sign-out and account deletion still only remove the token from the device. |
| G-03 | No developer app and no API budget (X-14) | Create the app in the X Developer Console, buy pay-per-use credit, set a spend alert, and decide whether posts with links (at $0.20 each) need a per-person daily cap | Owner | Before X is turned on | |
| G-04 | X mark greyed out while X is off (X-15) | Add `x`, `threads`, `instagram` and `facebook` to `brandLockedMarks` in `src/ui/NetworkMark.tsx`, and use X's own downloaded logo file | Engineering (code), owner (download) | Before X is turned on | |
| G-05 | Automation rules and brand guide couldn't be read (403) (X-08, X-15) | The owner opens help.x.com/en/rules-and-policies/x-automation and about.x.com/en/who-we-are/brand-toolkit in a browser, confirms this report, and records the dates | Owner | Before X is turned on | |

## Answers to common questions

**What X data does Open Media access?** Only the account's user ID and @username, through `GET /2/users/me`, plus permission to post as the person. It never reads timelines, followers, DMs or likes, and doesn't ask to like. (X-03, X-09, X-13)

**Does Open Media store X tokens or content on its servers?** No. The tokens, ID and username stay on the person's device: in the Keychain or Keystore on phones, and encrypted in the browser on the web. The server passes each post through to X and keeps nothing. (X-06, X-09)

**Does Open Media post to X without the person?** No. A post goes to X only when the person taps Post with X selected, and they see the exact text first. Agents, APIs and schedules can't post to X. (X-01, X-02, X-04)

**How does a person disconnect?** Disconnect in Settings → Cross-posting. Disconnecting also revokes Open Media's access at X. Signing out or deleting the Open Media account removes the token from the device; to revoke on X in that case: Settings → Security and account access → Apps and sessions. (X-10)

**How are the app's secrets handled?** The client secret will be a Cloudflare Worker secret, with Infisical as its source of truth. It is never in the code, the app or logs. (X-06)

**Which API and limits?** X API v2, `POST /2/tweets`, OAuth 2.0 with PKCE. Posts are checked against 280 weighted characters. X's rate limits are respected and Open Media never retries automatically. (X-07, X-11, X-12)

## Sources

| ID | Source | Read |
|---|---|---|
| S1 | X Developer Agreement (last updated 2026-04-27), https://docs.x.com/developer-terms/agreement | 2026-12-08 |
| S2 | X Developer Policy, https://docs.x.com/developer-terms/agreement-and-policy | 2026-12-08 |
| S3 | X Automation rules, https://help.x.com/en/rules-and-policies/x-automation (returned 403; search summary only) | 2026-12-08 |
| S4 | X API changelog, https://docs.x.com/changelog | 2026-12-08 |
| S5 | OAuth 2.0 authorization code flow with PKCE, https://docs.x.com/resources/fundamentals/authentication/oauth-2-0/authorization-code | 2026-12-08 |
| S6 | Create Post (`POST /2/tweets`), https://docs.x.com/x-api/posts/create-post, and rate limits, https://docs.x.com/x-api/fundamentals/rate-limits | 2026-12-08 |
| S7 | OAuth 2.0 user access tokens (revoke), https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token | 2026-12-08 |
| S8 | X API pricing, https://docs.x.com/x-api/getting-started/pricing | 2026-12-08 |
| S9 | X brand toolkit, https://about.x.com/en/who-we-are/brand-toolkit (returned 403; search summary only) | 2026-12-08 |

## Change log

| Date | Change |
|---|---|
| 2026-12-08 | Report created while X is built but off. Found G-01 to G-05. |
| 2026-12-08 | `like.write` removed and the approval text fixed (G-01 fixed). Disconnect revokes the token at X through `POST /v1/social/x/revoke` (G-02 fixed). Evidence lines updated for the changed `socialOAuth.ts`, `mailHandler.ts` and `oauthNetwork.ts`. |
| 2026-12-10 | Agents can reach X through the person's device (ADR 0048): the server now keeps the connected handle and profile link and the actions agents queue, never a key; the person's app signs each action. Rows added to *What Open Media accesses and keeps*. |

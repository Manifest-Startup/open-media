# Threads compliance report

| | |
|---|---|
| **Connection** | Threads: publishing a person's own Open Media posts to their Threads profile (posting only; Open Media never reads Threads) |
| **How it connects** | Threads API through Meta's OAuth (`threads.net/oauth/authorize`); scopes `threads_basic,threads_content_publish`; short-lived token exchanged on the server for a 60-day token (`th_exchange_token`); two-step publish (`POST /v1.0/me/threads` with `media_type=TEXT`, then `POST /v1.0/me/threads_publish`); `GET /v1.0/me?fields=id,username` |
| **Developer app** | Not created yet. Planned: a Meta app with the "Access the Threads API" use case in the Meta App Dashboard (developers.facebook.com/apps), owned by Open Media's Meta Business account; redirect `https://api.openmedia.site/v1/social/threads/callback`; data deletion `https://api.openmedia.site/v1/social/threads/data-deletion`, deauthorize `https://api.openmedia.site/v1/social/threads/deauthorize` (owner pastes these into the app's settings) |
| **Secrets** | `THREADS_APP_ID`, `THREADS_APP_SECRET` (the Threads app secret, which differs from the Meta app secret): to be Cloudflare Worker secrets on `convo-mail-sync`, with the source of truth in Infisical (OpenMedia → Production → `/worker`). Not set today. |
| **Status** | Built, off (no app). `/v1/social/status` → `"threads": false`; the app shows "Coming soon". |
| **Last reviewed** | 2026-12-10 by Claude Code for the owner |
| **Next review** | Before Threads is turned on, then 2027-06-08, or sooner if Meta changes its terms, the Threads API version or permissions |
| **Related ADRs** | [0033](../adrs/0033-every-social-network-bluesky-mastodon-nostr-and-official-oauth.md) |

## Summary

The posting design meets Meta's consent and data rules: each post is the person's own tap on Post, and the server keeps no tokens or Threads data. Threads can't be published for real accounts yet. The data deletion and deauthorize callbacks now exist (TH-06); the owner pastes their URLs into the Meta app's settings. App Review for both permissions, Business Verification and an EU data protection contact are owner steps (TH-09, TH-10). One smaller code gap: the 500-character check counts characters, while Threads counts emoji by UTF-8 bytes (TH-12). The 60-day token is now extended in its last week (TH-13).

## What Open Media accesses and keeps

| Data | Why | Where it lives | How long | How it is deleted |
|---|---|---|---|---|
| The connected Threads account's handle and profile link, and whether new posts go there by default | So the person's own agents can see which networks they connected (ADR 0048). Never a key, token or password. | `network_connections` on Open Media's server, readable only by the person (row-level security) | Until they disconnect Threads or delete their account | Deleted on disconnect; deleted with the account |
| Actions the person's agents queued for Threads (a post's text to cross-post, or the Threads post to like, reshare or reply to, and the result) | So the person's Open Media app can sign them with the key on their device (ADR 0048); the server cannot sign anything | `network_actions` on Open Media's server, readable only by the person | Kept with the account so the person and their agents can see what was done; pending ones expire unrun after 7 days | Deleted with the account; included in the data export |
| Threads long-lived access token (60 days) | To publish what the person chooses | The person's device only: Keychain/Keystore on phones; on web, encrypted (AES-GCM, non-extractable key in IndexedDB). Passes through the Open Media server for each post, and is never stored or logged there. | Until it expires, the person disconnects, signs out or deletes their account | Disconnect, sign-out and account deletion remove it from the device. The person can remove Open Media on Threads. |
| Threads user ID and username | The username shows which account is connected and builds the profile link | Same as the token, in the same record | Same as the token | Same as the token |
| IDs of posts published to Threads | Links "View on Threads" and avoids posting twice | The device's cross-post record | Last 300 posts | Sign-out and account deletion clear it |
| Threads feed, replies, insights, profile details | Not accessed | — | — | — |

## Requirements matrix

Sources are listed with IDs (S1…) under Sources. All were read on 2026-12-08.

| ID | Requirement | Source | How Open Media complies | Evidence | Status |
|---|---|---|---|---|---|
| TH-01 | Get consent before publishing content or acting on a person's behalf | S2 §1.7 | Each post goes to Threads only when the person taps Post (or Retry) with Threads selected. Agents, MCP and WebMCP can't reach Threads: the token is only on the device. | `src/ui/OpenMediaFeed.tsx:263`; `services/mail-sync/src/mailHandler.ts:365-395`; `src/connectors/publishing/oauthNetwork.ts:125-132` | Complies |
| TH-02 | Don't pre-fill content the person didn't create | S2 §5.6.2.d (messages; no post rule found in the current policy) | The composer is never pre-filled. The only addition is a link to Open Media's copy of a video, which the composer notes. | `src/domain/crossPosting.ts:170-180` | Complies |
| TH-03 | Process Platform Data only for the permitted purpose, and delete it when it is no longer needed, when the person asks or no longer has an account | S1 §3.a, §3.d.i | Only the user ID and username are kept, on the device, to post. Disconnect, sign-out and account deletion remove them. The server keeps nothing. | `services/mail-sync/src/socialOAuth.ts:179-183`; `oauthNetwork.ts:115-122`; `src/auth/supabase.ts:90-106`; `src/data/openMediaService.ts:159-168` | Complies |
| TH-04 | Publish a privacy policy at a public URL, enter it in the App Dashboard, explain what data is processed and how people ask for deletion | S1 §4.a–c | The privacy page's "Sharing to other networks" section names Threads and says what is kept, where, how to disconnect and delete, and how Meta deletion requests are answered | `services/mail-sync/src/agentSite.ts:485-492` (`https://openmedia.site/privacy`) | Complies (owner enters the URL when creating the app) |
| TH-05 | Keep access tokens and the app secret safe; don't transfer them | S1 §6.a.i, §6.a.iv; S5 (exchange on the server) | App secret: Worker secret only; the code exchange runs on the server. Token: Keychain/Keystore on phones, AES-GCM in the browser, tied to the Open Media user who connected it. | `socialOAuth.ts:180-181`; `src/auth/networkSecretStorage.ts:9-17`; `oauthNetwork.ts:66-75` | Complies |
| TH-06 | Give a data deletion URL (a callback that verifies Meta's `signed_request` and returns `{ url, confirmation_code }`, or an instructions page) and a deauthorize callback URL | S3; S6 (Threads app settings and publishing requirements) | Both callbacks exist. Open Media's server stores nothing from Threads, so the deletion callback verifies the request, derives a confirmation code from the network and user ID (nothing is stored) and links to a status page that says so and how to remove the sign-in from the device. Invalid signatures get a 400. | Routes `services/mail-sync/src/mailHandler.ts:145-159`: `POST /v1/social/threads/data-deletion` verifies `signed_request` with `THREADS_APP_SECRET` and returns `{ url, confirmation_code }`; `GET /v1/social/threads/data-deletion?code=…` serves the status page; `POST /v1/social/threads/deauthorize` verifies and confirms. `services/mail-sync/src/socialOAuth.ts:272` (`parseSignedRequest`, HMAC-SHA256), `:292` (`metaDataDeletion`), `:303` (`metaDeletionStatusPage`); privacy page `services/mail-sync/src/agentSite.ts:491`; test "Meta signed requests are verified with the app secret" in `services/mail-sync/src/socialOAuth.test.ts` | Complies (fixed 2026-12-08; owner enters both URLs in the app settings) |
| TH-07 | Give people an easy way to get support or report issues | S2 §1.8 | `/contact` page and in-app Report | `services/mail-sync/src/agentSite.ts:443-464` | Complies |
| TH-08 | CSRF protection on OAuth | S5 | `state` is random (`omc_` plus 32 hex characters plus the client), checked on the server and matched on the device | `socialOAuth.ts:75-80`; `src/connectors/publishing/oauthWindow.ts` | Complies |
| TH-09 | App Review with a screencast for `threads_basic` and `threads_content_publish`; without Advanced Access only Threads testers can be posted for | S4; S7 | Not submitted. The screencast must show sign-in from logged out, the approval, and a post published and then viewed on Threads. Meta's permissions reference describes `threads_basic` as for business apps, which needs confirming for a consumer app. | — | Gap (G-02) |
| TH-10 | Business Verification for Advanced Access; app icon, privacy policy URL, data deletion URL, and a Data Protection Officer contact if doing business in the EU | S4; S6 | Not done | — | Gap (G-03) |
| TH-11 | Publish in two steps: create a container, then publish it (Meta suggests waiting about 30 seconds) | S6 (posts) | Container, then a status check (`fields=status`) once a second, up to 10 times, stopping on `ERROR` or `EXPIRED`; then publish, then the permalink is read | `socialOAuth.ts:321-331`; test `services/mail-sync/src/socialOAuth.test.ts` ("Threads publishes in two steps and returns the permalink"; it doesn't exercise a container that is still in progress) | Complies (fixed 2026-12-08) |
| TH-12 | Text is up to 500 characters, with emoji counted by UTF-8 byte length | S6 (posts) | Checked against 500 code points before posting, so emoji-heavy posts near the limit can be refused by Threads with its own message | `src/domain/crossPosting.ts:90`, `:177-179` | Partial (G-04) |
| TH-13 | Long-lived tokens last 60 days and can be refreshed with `th_refresh_token` once at least 24 hours old | S5 | When the token is in its last week (`needsRefresh`), the publish route extends it with `th_refresh_token` on the server and returns the new token, which the device stores. Threads sessions have no refresh token, and none is needed. | `services/mail-sync/src/socialOAuth.ts:209-230` (`refreshSession`: the refresh-token check is only for X and LinkedIn, `:211`; the Threads branch `:222-227`), `:233`; `services/mail-sync/src/mailHandler.ts:393`; device keeps the new token `src/connectors/publishing/oauthNetwork.ts:131`; tests "Threads and Instagram extend their 60-day token without a refresh token" and "60-day tokens refresh in their last week; X refreshes near expiry" | Complies (fixed 2026-12-08) |
| TH-14 | 250 API-published posts per profile per rolling 24 hours | S6 (overview) | A 429 becomes "Threads is limiting posts right now. Try again later." and is not retried. The Worker allows 10 sends per minute per user. | `socialOAuth.ts:137`; `mailHandler.ts:391` | Complies |
| TH-15 | Use only the Threads logo from Meta's Brand Resource Center, unaltered | S2 §2.4; S8 | The Threads glyph comes from the Ionicons font and is greyed out while Threads is off | `src/ui/NetworkMark.tsx:16`, `:24`, `:36` | Gap (G-07) |
| TH-16 | Revocation | S1 §3.d.i | Disconnect removes the token from the device and tells the person where to remove Open Media on Threads (Settings → Account → Website permissions). Threads has no revoke endpoint, so the Worker's revoke route does nothing for Threads. Meta's deauthorize callback is answered (TH-06). | `oauthNetwork.ts:28`, `:115-122` | Complies |

## Gaps and remediation

| ID | Gap | Fix | Owner | Due | Done |
|---|---|---|---|---|---|
| G-01 | No data deletion callback and no deauthorize callback (TH-06) | **Code.** Add `POST /v1/social/threads/data-deletion` and `POST /v1/social/threads/deauthorize` on the Worker (one handler for Threads, Instagram and Facebook, each verified with that network's own app secret). Split `signed_request` at the first ".", base64url-decode, check HMAC-SHA256 of the payload with the app secret, read `user_id`. Deletion returns `{ url: "https://openmedia.site/v1/social/deletion/<code>", confirmation_code: "<code>" }`. The status page says Open Media keeps no Threads data on its servers and that the sign-in on the person's devices stops working. Add tests with a signed request made from a test secret. | Engineering | Before Threads is turned on | Fixed 2026-12-08 (routes under `/v1/social/threads/`, status page at `?code=`). Owner step left: paste `https://api.openmedia.site/v1/social/threads/data-deletion` and `https://api.openmedia.site/v1/social/threads/deauthorize` into the Threads app settings. |
| G-02 | No App Review for `threads_basic` and `threads_content_publish` (TH-09) | Record the screencast from a logged-out state, submit both permissions, and confirm with Meta that a consumer app may use `threads_basic` | Owner | Before Threads is turned on | |
| G-03 | No Business Verification, no EU data protection contact in the app settings (TH-10) | Verify Open Media's business in Meta Business Manager and fill the app's privacy, deletion and contact fields | Owner | Before Threads is turned on | |
| G-04 | Length check counts characters, Threads counts emoji by bytes (TH-12) | Count with Threads' rule in `prepareCrossPost` and add a test with emoji | Engineering | Before Threads is turned on | |
| G-05 | No wait between container and publish (TH-11) | Check the container's `status` (as Instagram does) before publishing, with a short limit | Engineering | Before Threads is turned on | Fixed 2026-12-08 |
| G-06 | Token not refreshed (TH-13) | Refresh through `th_refresh_token` on the server when the token is older than a day and within a week of expiry, and keep the new one on the device. **Code.** The branch, `needsRefresh` and the device update exist; what remains is to let `refreshSession` reach the Threads branch without a `refreshToken` (move the early throw into the X and LinkedIn branches) and add a test that a Threads session in its last week gets a new token. | Engineering | Nice to have | Fixed 2026-12-08 |
| G-07 | Threads mark from an icon font and greyed out (TH-15) | Use the logo from Meta's Brand Resource Center, and add `threads` to `brandLockedMarks` | Engineering (code), owner (download) | Before Threads is turned on | |

## Answers to common questions

**What Threads data does Open Media access?** Only the person's Threads user ID and username (`threads_basic`), plus permission to publish (`threads_content_publish`). It never reads their feed, replies or insights. (TH-03)

**Does Open Media store Threads data or tokens on its servers?** No. The token, ID and username stay on the person's device: in the Keychain or Keystore on phones, and encrypted in the browser on the web. The server exchanges the code with the app secret and passes posts through, and keeps nothing. (TH-03, TH-05)

**Does Open Media publish without the person?** No. A post goes to Threads only when they tap Post with Threads selected. Agents, APIs and schedules can't post to Threads. (TH-01, TH-02)

**How does a person disconnect or delete their data?** Disconnect in Settings → Cross-posting, or sign out or delete the Open Media account. To remove Open Media on Threads too: Settings → Account → Website permissions. Meta's data deletion requests are answered by the callback, which confirms with a code and a status page because the server keeps no Threads data. (TH-06, TH-16)

**Which API and limits?** Threads API v1.0, two-step text publishing, 500 characters, and Meta's limit of 250 API posts a day. Open Media never retries automatically. (TH-11, TH-12, TH-14)

## Sources

| ID | Source | Read |
|---|---|---|
| S1 | Meta Platform Terms, https://developers.facebook.com/terms/ | 2026-12-08 |
| S2 | Meta Developer Policies, https://developers.facebook.com/devpolicy/ | 2026-12-08 |
| S3 | Data Deletion Request Callback, https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback | 2026-12-08 |
| S4 | Access levels, https://developers.facebook.com/docs/graph-api/overview/access-levels/, and permissions reference, https://developers.facebook.com/docs/permissions | 2026-12-08 |
| S5 | Threads long-lived tokens, https://developers.facebook.com/docs/threads/get-started/long-lived-tokens | 2026-12-08 |
| S6 | Threads API: overview (limits), https://developers.facebook.com/docs/threads/overview; posts, https://developers.facebook.com/docs/threads/posts; Threads use case setup, https://developers.facebook.com/documentation/development/create-an-app/threads-use-case.md | 2026-12-08 |
| S7 | App Review screen recordings, https://developers.facebook.com/docs/app-review/submission-guide/screen-recordings | 2026-12-08 |
| S8 | Threads brand resources, https://www.meta.com/brand/resources/threads/ | 2026-12-08 |

## Change log

| Date | Change |
|---|---|
| 2026-12-08 | Report created while Threads is built but off. Found G-01 to G-07. |
| 2026-12-08 | Data deletion and deauthorize callbacks added (G-01 fixed; owner pastes the URLs). Container status check before publish (G-05 fixed). A 60-day refresh branch was added but can't run, because `refreshSession` requires a refresh token first (G-06 still open, fix described). Evidence lines updated for the changed `socialOAuth.ts`, `mailHandler.ts` and `oauthNetwork.ts`. |
| 2026-12-08 | `refreshSession` no longer needs a refresh token for Threads, so the 60-day token is extended with `th_refresh_token` in its last week, with a test (G-06 fixed). `socialOAuth.ts` line references updated. |
| 2026-12-10 | Agents can reach Threads through the person's device (ADR 0048): the server now keeps the connected handle and profile link and the actions agents queue, never a key; the person's app signs each action. Rows added to *What Open Media accesses and keeps*. |

# Instagram compliance report

| | |
|---|---|
| **Connection** | Instagram: publishing a person's own Open Media video posts as Reels on their Instagram professional account (posting only; Open Media never reads Instagram) |
| **How it connects** | Instagram API with Instagram Login (`instagram.com/oauth/authorize`); scopes `instagram_business_basic,instagram_business_content_publish`; short-lived token exchanged on the server for a 60-day token (`ig_exchange_token`); Graph API `v23.0`: `POST /{ig-id}/media` (`media_type=REELS`, `video_url`, `caption`), poll `status_code`, then `POST /{ig-id}/media_publish` |
| **Developer app** | Not created yet. Planned: a Meta app with the Instagram API (Instagram Login) product in the Meta App Dashboard, owned by Open Media's Meta Business account; redirect `https://api.openmedia.site/v1/social/instagram/callback`; data deletion `https://api.openmedia.site/v1/social/instagram/data-deletion`, deauthorize `https://api.openmedia.site/v1/social/instagram/deauthorize` (owner pastes these into the app's settings) |
| **Secrets** | `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` (the Instagram app secret): to be Cloudflare Worker secrets on `convo-mail-sync`, with the source of truth in Infisical (OpenMedia → Production → `/worker`). Not set today. |
| **Status** | Built, off (no app). `/v1/social/status` → `"instagram": false`; the app shows "Coming soon". |
| **Last reviewed** | 2026-12-10 by Claude Code for the owner |
| **Next review** | Before Instagram is turned on, then 2027-06-08, or sooner if Meta changes its terms, the Graph API version or permissions |
| **Related ADRs** | [0033](../adrs/0033-every-social-network-bluesky-mastodon-nostr-and-official-oauth.md) |

## Summary

The posting design meets Meta's consent and data rules: a Reel goes to Instagram only when the person taps Post, and the server keeps no tokens or Instagram data. Instagram can't be used by real accounts yet. The deauthorize and data deletion callbacks Meta requires now exist (IG-06); the owner pastes their URLs into the app settings. App Review, Business Verification and a verified business connection are owner steps (IG-09, IG-10). The 60-day token is now extended in its last week (IG-13). Graph API `v23.0` must be checked against Meta's version schedule before launch (IG-14).

## What Open Media accesses and keeps

| Data | Why | Where it lives | How long | How it is deleted |
|---|---|---|---|---|
| The connected Instagram account's handle and profile link, and whether new posts go there by default | So the person's own agents can see which networks they connected (ADR 0048). Never a key, token or password. | `network_connections` on Open Media's server, readable only by the person (row-level security) | Until they disconnect Instagram or delete their account | Deleted on disconnect; deleted with the account |
| Actions the person's agents queued for Instagram (a post's text to cross-post, or the Instagram post to like, reshare or reply to, and the result) | So the person's Open Media app can sign them with the key on their device (ADR 0048); the server cannot sign anything | `network_actions` on Open Media's server, readable only by the person | Kept with the account so the person and their agents can see what was done; pending ones expire unrun after 7 days | Deleted with the account; included in the data export |
| Instagram long-lived access token (60 days) | To publish the Reels the person chooses | The person's device only: Keychain/Keystore on phones; on web, encrypted (AES-GCM, non-extractable key in IndexedDB). Passes through the Open Media server for each post, and is never stored or logged there. | Until it expires, the person disconnects, signs out or deletes their account | Disconnect, sign-out and account deletion remove it from the device. The person can remove Open Media on Instagram. |
| Instagram user ID and username | The user ID is where the Reel is published; the username shows which account is connected | Same as the token, in the same record | Same as the token | Same as the token |
| IDs of Reels published to Instagram | Links "View on Instagram" and avoids posting twice | The device's cross-post record | Last 300 posts | Sign-out and account deletion clear it |
| The video | Instagram downloads it from Open Media's public video URL to make the Reel | Open Media's own storage, as for every Open Media video post | As long as the Open Media post exists | Deleting the post |
| Instagram feed, DMs, comments, insights, followers | Not accessed | — | — | — |

## Requirements matrix

Sources are listed with IDs (S1…) under Sources. All were read on 2026-12-08.

| ID | Requirement | Source | How Open Media complies | Evidence | Status |
|---|---|---|---|---|---|
| IG-01 | Get consent before publishing content or acting on a person's behalf | S2 §1.7 | A Reel goes to Instagram only when the person taps Post (or Retry) with Instagram selected. Agents, MCP and WebMCP can't reach Instagram: the token is only on the device. | `src/ui/OpenMediaFeed.tsx:263`; `services/mail-sync/src/mailHandler.ts:365-395`; `src/connectors/publishing/oauthNetwork.ts:125-132` | Complies |
| IG-02 | Don't pre-fill content the person didn't create | S2 §5.6.2.d (messages; no post rule found in the current policy) | The caption is the person's own text, unchanged | `src/domain/crossPosting.ts:164-169`; `services/mail-sync/src/socialOAuth.ts:348` | Complies |
| IG-03 | Process Platform Data only for the permitted purpose, and delete it when no longer needed or when the person asks | S1 §3.a, §3.d.i | Only the user ID and username are kept, on the device, to publish. Disconnect, sign-out and account deletion remove them. The server keeps nothing. | `socialOAuth.ts:190-194`; `oauthNetwork.ts:115-122`; `src/auth/supabase.ts:90-106`; `src/data/openMediaService.ts:159-168` | Complies |
| IG-04 | Privacy policy at a public URL, in the App Dashboard, explaining what is processed and how to ask for deletion | S1 §4.a–c | The privacy page's "Sharing to other networks" section names Instagram and says what is kept, where, how to disconnect and delete, and how Meta deletion requests are answered | `services/mail-sync/src/agentSite.ts:485-492` | Complies (owner enters the URL when creating the app) |
| IG-05 | Keep access tokens and the app secret safe; don't transfer them | S1 §6.a.i, §6.a.iv | App secret: Worker secret only; the exchange runs on the server. Token: Keychain/Keystore on phones, AES-GCM in the browser, tied to the Open Media user who connected it. | `socialOAuth.ts:191-192`; `src/auth/networkSecretStorage.ts:9-17`; `oauthNetwork.ts:66-75` | Complies |
| IG-06 | Add a deauthorize callback URL and a data deletion request URL (callback verifying `signed_request` and returning `{ url, confirmation_code }`, or instructions) | S3; S5 (setup, step 9) | Both callbacks exist, shared with Threads and Facebook. The server stores nothing from Instagram, so the deletion callback verifies the request, derives a confirmation code (nothing is stored) and links to a status page that says so. Invalid signatures get a 400. | Routes `services/mail-sync/src/mailHandler.ts:145-159`: `POST /v1/social/instagram/data-deletion` verifies `signed_request` with `INSTAGRAM_APP_SECRET` and returns `{ url, confirmation_code }`; `GET /v1/social/instagram/data-deletion?code=…` serves the status page; `POST /v1/social/instagram/deauthorize` verifies and confirms. `services/mail-sync/src/socialOAuth.ts:272` (`parseSignedRequest`, HMAC-SHA256), `:292` (`metaDataDeletion`), `:303` (`metaDeletionStatusPage`); privacy page `services/mail-sync/src/agentSite.ts:491`; test "Meta signed requests are verified with the app secret" in `services/mail-sync/src/socialOAuth.test.ts` | Complies (fixed 2026-12-08; owner enters both URLs in the app settings) |
| IG-07 | Only professional (business or creator) accounts; no Facebook Page needed | S5 (overview) | The approval prompt says Open Media publishes Reels "to your professional account" | `oauthNetwork.ts:22` | Complies |
| IG-08 | Media must be on a public server; text-only posts aren't possible | S6 | Instagram is offered only for posts with a video, and only when the video's URL is publicly reachable; otherwise the composer explains why before publishing | `src/domain/crossPosting.ts:164-169`; `socialOAuth.ts:346` | Complies |
| IG-09 | App Review with a screencast for `instagram_business_basic` and `instagram_business_content_publish`; Advanced Access needs Business Verification | S4; S5; S7 | Not submitted | — | Gap (G-02) |
| IG-10 | Connect the app to a verified business before publishing it | S5 (setup) | Not done | — | Gap (G-03) |
| IG-11 | Create a container, wait for it to finish processing, then publish | S6 | Polls `status_code` every 3 seconds up to 20 times, stops on `ERROR` or `EXPIRED`, then publishes and reads the permalink | `socialOAuth.ts:347-359` | Complies |
| IG-12 | Caption up to 2,200 characters; 100 API posts per account per rolling 24 hours (the same page also says 50 for carousels) | S6 | Caption length checked before posting. A 429 becomes a plain "limiting posts" message and is not retried. One Reel per tap, never a carousel. | `crossPosting.ts:92`, `:167`; `socialOAuth.ts:137`; `mailHandler.ts:391` | Complies |
| IG-13 | Long-lived tokens last 60 days and can be refreshed once at least 24 hours old | S5 (business login) | When the token is in its last week (`needsRefresh`), the publish route extends it with `ig_refresh_token` on the server and returns the new token, which the device stores. Instagram sessions have no refresh token, and none is needed. | `services/mail-sync/src/socialOAuth.ts:209-230` (`refreshSession`: the refresh-token check is only for X and LinkedIn, `:211`; the Instagram branch `:222-227`), `:233`; `services/mail-sync/src/mailHandler.ts:393`; device keeps the new token `src/connectors/publishing/oauthNetwork.ts:131`; tests "Threads and Instagram extend their 60-day token without a refresh token" and "60-day tokens refresh in their last week; X refreshes near expiry" | Complies (fixed 2026-12-08) |
| IG-14 | Use a supported Graph API version | S5 | `v23.0` is fixed in code, shared with Facebook | `socialOAuth.ts:35` | Unclear (G-05) |
| IG-15 | Use the Instagram brand only as provided; don't modify the word or logo, or imply endorsement | S2 §2.4; S8 | The name is written "Instagram". The glyph comes from the Ionicons font and is greyed out while Instagram is off. | `src/ui/NetworkMark.tsx:16`, `:24`, `:36` | Gap (G-06) |
| IG-16 | Support and issue reporting | S2 §1.8 | `/contact` page and in-app Report | `services/mail-sync/src/agentSite.ts:443-464` | Complies |

## Gaps and remediation

| ID | Gap | Fix | Owner | Due | Done |
|---|---|---|---|---|---|
| G-01 | No deauthorize or data deletion callback (IG-06) | **Code.** Same shared Worker handler as Threads and Facebook: `POST /v1/social/instagram/deauthorize` and `POST /v1/social/instagram/data-deletion`, verifying `signed_request` with `INSTAGRAM_APP_SECRET` and returning `{ url, confirmation_code }` with a status page that says nothing is stored on the server | Engineering | Before Instagram is turned on | Fixed 2026-12-08. Owner step left: paste `https://api.openmedia.site/v1/social/instagram/data-deletion` and `https://api.openmedia.site/v1/social/instagram/deauthorize` into the app settings. |
| G-02 | No App Review (IG-09) | Record and submit the screencast: sign-in from logged out, approval, a Reel published and then viewed on Instagram | Owner | Before Instagram is turned on | |
| G-03 | No Business Verification or verified business connection (IG-10) | Verify the business in Meta Business Manager and connect the app | Owner | Before Instagram is turned on | |
| G-04 | Token not refreshed (IG-13) | Refresh on the server (`ig_refresh_token`) when the token is more than a day old and within a week of expiry; keep the new one on the device. **Code.** The branch exists; what remains is the same `refreshSession` fix as Threads G-06 and a test that an Instagram session in its last week gets a new token. | Engineering | Nice to have | Fixed 2026-12-08 |
| G-05 | Graph API version not checked (IG-14) | Check `v23.0` against Meta's changelog, bump if needed, and make it a Worker variable like `LINKEDIN_API_VERSION` | Engineering | Before Instagram is turned on | |
| G-06 | Instagram mark from an icon font and greyed out (IG-15) | Use the glyph from Meta's Brand Resource Center and add `instagram` to `brandLockedMarks` | Engineering (code), owner (download) | Before Instagram is turned on | |

## Answers to common questions

**What Instagram data does Open Media access?** The account's user ID and username (`instagram_business_basic`), plus permission to publish (`instagram_business_content_publish`). It never reads the feed, DMs, comments or insights. (IG-03)

**Does Open Media store Instagram data or tokens on its servers?** No. The token, ID and username stay on the person's device. The server exchanges the code with the app secret and passes each Reel through, and keeps nothing. (IG-03, IG-05)

**Does Open Media publish without the person?** No. A Reel goes to Instagram only when they tap Post with Instagram selected. Agents, APIs and schedules can't post to Instagram. (IG-01)

**Why only videos?** Instagram's API doesn't take text-only posts, so Open Media sends posts with a video as Reels and explains this in the composer for other posts. (IG-08)

**How does a person disconnect or delete their data?** Disconnect in Settings → Cross-posting, or sign out or delete the Open Media account. To remove Open Media on Instagram too: Settings → Website permissions → Apps and websites. Meta's deletion and deauthorize requests are answered by Open Media's callbacks. (IG-03, IG-06)

## Sources

| ID | Source | Read |
|---|---|---|
| S1 | Meta Platform Terms, https://developers.facebook.com/terms/ | 2026-12-08 |
| S2 | Meta Developer Policies, https://developers.facebook.com/devpolicy/ | 2026-12-08 |
| S3 | Data Deletion Request Callback, https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback | 2026-12-08 |
| S4 | Access levels, https://developers.facebook.com/docs/graph-api/overview/access-levels/, and permissions reference, https://developers.facebook.com/docs/permissions | 2026-12-08 |
| S5 | Instagram platform overview, https://developers.facebook.com/docs/instagram-platform/overview; business login, https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login; app setup, https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/create-a-meta-app-with-instagram | 2026-12-08 |
| S6 | Content publishing, https://developers.facebook.com/docs/instagram-platform/content-publishing | 2026-12-08 |
| S7 | App Review screen recordings, https://developers.facebook.com/docs/app-review/submission-guide/screen-recordings | 2026-12-08 |
| S8 | Instagram brand resources, https://www.meta.com/brand/resources/instagram/instagram-brand/ | 2026-12-08 |

## Change log

| Date | Change |
|---|---|
| 2026-12-08 | Report created while Instagram is built but off. Found G-01 to G-06. |
| 2026-12-08 | Data deletion and deauthorize callbacks added (G-01 fixed; owner pastes the URLs). A 60-day refresh branch was added but can't run, because `refreshSession` requires a refresh token first (G-04 still open, fix described). Evidence lines updated for the changed `socialOAuth.ts`, `mailHandler.ts` and `oauthNetwork.ts`. |
| 2026-12-08 | `refreshSession` no longer needs a refresh token for Instagram, so the 60-day token is extended with `ig_refresh_token` in its last week, with a test (G-04 fixed). `socialOAuth.ts` line references updated. |
| 2026-12-10 | Agents can reach Instagram through the person's device (ADR 0048): the server now keeps the connected handle and profile link and the actions agents queue, never a key; the person's app signs each action. Rows added to *What Open Media accesses and keeps*. |

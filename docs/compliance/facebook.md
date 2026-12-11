# Facebook Pages compliance report

| | |
|---|---|
| **Connection** | Facebook Pages: publishing a person's own Open Media posts to a Facebook Page they manage (posting only; Facebook doesn't let apps post to personal profiles, and Open Media never reads Facebook) |
| **How it connects** | Facebook Login (`facebook.com/v23.0/dialog/oauth`); scopes `pages_show_list,pages_manage_posts,pages_read_engagement`; code exchanged on the server, then for a long-lived user token (`fb_exchange_token`); Page token from `GET /me/accounts`; posts with `POST /{page-id}/feed` |
| **Developer app** | Not created yet. Planned: a Meta app (Business type) with Facebook Login and the Pages API in the Meta App Dashboard, owned by Open Media's Meta Business account; redirect `https://api.openmedia.site/v1/social/facebook/callback`; data deletion `https://api.openmedia.site/v1/social/facebook/data-deletion`, deauthorize `https://api.openmedia.site/v1/social/facebook/deauthorize` (owner pastes these into the app's settings) |
| **Secrets** | `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`: to be Cloudflare Worker secrets on `convo-mail-sync`, with the source of truth in Infisical (OpenMedia → Production → `/worker`). Not set today. |
| **Status** | Built, off (no app). `/v1/social/status` → `"facebook": false`; the app shows "Coming soon". |
| **Last reviewed** | 2026-12-10 by Claude Code for the owner |
| **Next review** | Before Facebook is turned on, then 2027-06-08, or sooner if Meta changes its terms, the Graph API version or permissions |
| **Related ADRs** | [0033](../adrs/0033-every-social-network-bluesky-mastodon-nostr-and-official-oauth.md) |

## Summary

Posting is the person's own tap on Post and the server keeps nothing, which meets Meta's consent and data rules. The data deletion and deauthorize callbacks now exist (FB-06), people who manage several Pages choose the one to post to (FB-03), and disconnecting removes Open Media's permissions at Facebook (FB-12). App Review, which for `pages_manage_posts` expects a screencast of creating, editing and deleting a post, and Business Verification are owner steps (FB-09, FB-10).

## What Open Media accesses and keeps

| Data | Why | Where it lives | How long | How it is deleted |
|---|---|---|---|---|
| The connected Facebook account's handle and profile link, and whether new posts go there by default | So the person's own agents can see which networks they connected (ADR 0048). Never a key, token or password. | `network_connections` on Open Media's server, readable only by the person (row-level security) | Until they disconnect Facebook or delete their account | Deleted on disconnect; deleted with the account |
| Actions the person's agents queued for Facebook (a post's text to cross-post, or the Facebook post to like, reshare or reply to, and the result) | So the person's Open Media app can sign them with the key on their device (ADR 0048); the server cannot sign anything | `network_actions` on Open Media's server, readable only by the person | Kept with the account so the person and their agents can see what was done; pending ones expire unrun after 7 days | Deleted with the account; included in the data export |
| Page access token for one Page | To publish to that Page what the person chooses | The person's device only: Keychain/Keystore on phones; on web, encrypted (AES-GCM, non-extractable key in IndexedDB). Passes through the Open Media server for each post, and is never stored or logged there. | A Page token made from a long-lived user token doesn't expire. It lasts until the person disconnects, signs out or deletes their account, or removes Open Media on Facebook. | Disconnect, sign-out and account deletion remove it from the device; it stays valid at Facebook until the person removes Open Media there (G-03) |
| Page ID and Page name | Where posts go, and which Page is connected | Same as the token | Same as the token | Same as the token |
| Long-lived user token and the list of the person's Pages | Read once on the server to find a Page token | Server memory during the connect request only; never stored or returned | The length of one request | Discarded at the end of the request |
| IDs of posts published to the Page | Links "View on Facebook" and avoids posting twice | The device's cross-post record | Last 300 posts | Sign-out and account deletion clear it |
| Profile, friends, feed, Page insights, comments, messages | Not accessed | — | — | — |

## Requirements matrix

Sources are listed with IDs (S1…) under Sources. All were read on 2026-12-08.

| ID | Requirement | Source | How Open Media complies | Evidence | Status |
|---|---|---|---|---|---|
| FB-01 | Get consent before publishing content or acting on a person's behalf | S2 §1.7 | Each post goes to the Page only when the person taps Post (or Retry) with Facebook selected. Agents, MCP and WebMCP can't reach Facebook: the token is only on the device. | `src/ui/OpenMediaFeed.tsx:263`; `services/mail-sync/src/mailHandler.ts:365-395`; `src/connectors/publishing/oauthNetwork.ts:125-132` | Complies |
| FB-02 | Don't pre-fill content the person didn't create | S2 §5.6.2.d (messages; no post rule found in the current policy) | The message is the person's own text; a video goes as a link to Open Media's copy, which the composer notes | `src/domain/crossPosting.ts:170-180`; `services/mail-sync/src/socialOAuth.ts:362` | Complies |
| FB-03 | The person knows and chooses where content goes; consent must be informed | S2 §1.7; S1 §4.b | Connecting reads the person's Pages from `/me/accounts`. With one Page, that Page is used. With several, the server returns only their IDs and names, the app asks "Which Facebook Page?", and the server then returns the token for the chosen Page only. The device stores only that Page's token, ID and name; the user token is held in memory only while the person chooses. The connected Page's name is shown in Settings. The approval prompt before sign-in still says "a Facebook Page you manage", because the Page isn't known yet. | `services/mail-sync/src/socialOAuth.ts:156`, `:163` (`chooseFacebookPage`), `:196-203`; `POST /v1/social/facebook/page` `services/mail-sync/src/mailHandler.ts:379-385`; client prompt `src/connectors/publishing/oauthNetwork.ts:103-108`, stored session `:110-111`; test "a person with several Facebook Pages chooses one; one Page is used directly" | Complies (fixed 2026-12-08) |
| FB-04 | Process Platform Data only for the permitted purpose; delete it when no longer needed or when the person asks | S1 §3.a, §3.d.i | The user token and Page list are used only during connect and never stored. Only the Page token, ID and name are kept, on the device. | `socialOAuth.ts:196-203`; `oauthNetwork.ts:115-122`; `src/auth/supabase.ts:90-106`; `src/data/openMediaService.ts:159-168` | Complies |
| FB-05 | Privacy policy at a public URL, in the App Dashboard, explaining what is processed and how to ask for deletion | S1 §4.a–c | The privacy page's "Sharing to other networks" section names Facebook Pages and says how Meta deletion requests are answered | `services/mail-sync/src/agentSite.ts:485-492` | Complies (owner enters the URL when creating the app) |
| FB-06 | Give a data deletion callback or instructions URL; the callback verifies `signed_request` and returns `{ url, confirmation_code }` | S3 | Both callbacks exist, shared with Threads and Instagram. The server stores nothing from Facebook, so the deletion callback verifies the request, derives a confirmation code (nothing is stored) and links to a status page that says so. Invalid signatures get a 400. | Routes `services/mail-sync/src/mailHandler.ts:145-159`: `POST /v1/social/facebook/data-deletion` verifies `signed_request` with `FACEBOOK_APP_SECRET` and returns `{ url, confirmation_code }`; `GET /v1/social/facebook/data-deletion?code=…` serves the status page; `POST /v1/social/facebook/deauthorize` verifies and confirms. `services/mail-sync/src/socialOAuth.ts:272` (`parseSignedRequest`, HMAC-SHA256), `:292` (`metaDataDeletion`), `:303` (`metaDeletionStatusPage`); privacy page `services/mail-sync/src/agentSite.ts:491`; test "Meta signed requests are verified with the app secret" in `services/mail-sync/src/socialOAuth.test.ts` | Complies (fixed 2026-12-08; owner enters both URLs in the app settings) |
| FB-07 | Keep access tokens and the app secret safe; don't transfer them | S1 §6.a.i, §6.a.iv | App secret: Worker secret only; exchanges run on the server. Page token: Keychain/Keystore on phones, AES-GCM in the browser, tied to the Open Media user who connected it. | `socialOAuth.ts:197-198`; `src/auth/networkSecretStorage.ts:9-17`; `oauthNetwork.ts:66-75` | Complies |
| FB-08 | Publish to a Page with `POST /{page-id}/feed` and a Page access token; the person needs content rights on the Page | S5 | Exactly that. If the person manages no Page, connecting stops with a plain message. | `socialOAuth.ts:201`, `:362-363` | Complies |
| FB-09 | App Review with a screencast for each permission; `pages_manage_posts` expects creating, editing and deleting a post, and depends on `pages_read_engagement` and `pages_show_list` | S4; S6 | Not submitted. Open Media only creates posts, so the review notes must explain why edit and delete aren't shown, or deleting copies must be built (see G-05). | — | Gap (G-04) |
| FB-10 | Business Verification for Advanced Access | S4 | Not done | — | Gap (G-04) |
| FB-11 | Ask only for the permissions needed | S4 | The three Page permissions are the minimum for posting: `pages_manage_posts` depends on the other two. No profile, friends or email permissions. | `socialOAuth.ts:97` | Complies |
| FB-12 | Let people withdraw access; delete data when it is no longer needed | S1 §3.d.i | Disconnect first calls the Worker's `POST /v1/social/facebook/revoke`, which sends `DELETE /me/permissions` with the Page token (best effort), then removes the token from the device. The prompt says so and points to Settings → Business integrations to check. | `oauthNetwork.ts:31`, `:115-122`; `services/mail-sync/src/socialOAuth.ts:243-256` (`revokeSocial`); `services/mail-sync/src/mailHandler.ts:387-389`; test "disconnecting revokes at X and Facebook" | Complies (fixed 2026-12-08) |
| FB-13 | Use a supported Graph API version | S5 | `v23.0` is fixed in code | `socialOAuth.ts:35` | Unclear (G-06) |
| FB-14 | Rate limits and errors | S5 | A 429 or an expired session becomes a plain message and is never retried. The Worker allows 10 sends per minute per user. | `socialOAuth.ts:135-142`; `mailHandler.ts:391` | Complies |
| FB-15 | Use the Facebook logo complete and unaltered, never recoloured, only from Meta's downloads | S2 §2.4; S7 | The glyph comes from the Ionicons font and is greyed out while Facebook is off | `src/ui/NetworkMark.tsx:17`, `:24`, `:36` | Gap (G-07) |
| FB-16 | Support and issue reporting | S2 §1.8 | `/contact` page and in-app Report | `services/mail-sync/src/agentSite.ts:443-464` | Complies |

## Gaps and remediation

| ID | Gap | Fix | Owner | Due | Done |
|---|---|---|---|---|---|
| G-01 | No data deletion callback (FB-06) | **Code.** Shared Worker handler with Threads and Instagram: `POST /v1/social/facebook/data-deletion` (and `/deauthorize`), verifying `signed_request` with `FACEBOOK_APP_SECRET`, returning `{ url, confirmation_code }` and a status page that says nothing is stored on the server | Engineering | Before Facebook is turned on | Fixed 2026-12-08. Owner step left: paste `https://api.openmedia.site/v1/social/facebook/data-deletion` and `https://api.openmedia.site/v1/social/facebook/deauthorize` into the app settings. |
| G-02 | Posts to the first Page without letting the person choose (FB-03) | **Code.** Return the list of Pages (ID and name only) from `/v1/social/facebook/token` and let the person pick one before anything is stored; name the chosen Page in the approval and in Settings. Never send the other Pages' tokens to the device. | Engineering | Before Facebook is turned on | Fixed 2026-12-08 (the approval prompt names no Page, because it comes before sign-in; Settings shows the chosen Page) |
| G-03 | Page token never expires and isn't revoked on disconnect (FB-12) | **Code.** Add a Worker route that calls `DELETE /me/permissions` with the person's token, and call it from `disconnect()`. Because the user token isn't kept, either keep it on the device for this, or revoke with the Page token and document the result. | Engineering | Before Facebook is turned on | Fixed 2026-12-08 (revoked with the Page token, best effort) |
| G-04 | No App Review and no Business Verification (FB-09, FB-10) | Verify the business, then submit `pages_show_list`, `pages_read_engagement` and `pages_manage_posts` with a screencast from logged out to a post seen on the Page | Owner | Before Facebook is turned on | |
| G-05 | Copies on the Page aren't deleted when the Open Media post is deleted | Implement `removeCopy` for Facebook (`DELETE /{post-id}`), after asking the person. This also helps the `pages_manage_posts` review. | Engineering | Nice to have | |
| G-06 | Graph API version not checked (FB-13) | Check `v23.0` against Meta's changelog, bump if needed, and make it a Worker variable | Engineering | Before Facebook is turned on | |
| G-07 | Facebook mark from an icon font and greyed out (FB-15) | Use the logo from Meta's Brand Resource Center and add `facebook` to `brandLockedMarks` | Engineering (code), owner (download) | Before Facebook is turned on | |

## Answers to common questions

**What Facebook data does Open Media access?** The list of Pages the person manages, once, to find a Page to post to, and then that Page's ID, name and access token. It never reads the person's profile, friends, feed, insights, comments or messages. (FB-04, FB-11)

**Does Open Media store Facebook data or tokens on its servers?** No. The user token and Page list are used during connect and discarded. The Page token, ID and name stay on the person's device. (FB-04, FB-07)

**Does Open Media post without the person?** No. A post goes to the Page only when they tap Post with Facebook selected. Agents, APIs and schedules can't post to Facebook. (FB-01)

**Can Open Media post to my personal profile?** No. Facebook allows apps to post only to Pages. (FB-08)

**How does a person disconnect or delete their data?** Disconnect in Settings → Cross-posting, or sign out or delete the Open Media account. Disconnecting also removes Open Media's permissions on Facebook; to check, open Settings → Business integrations. Meta's deletion requests are answered by Open Media's callback. (FB-06, FB-12)

## Sources

| ID | Source | Read |
|---|---|---|
| S1 | Meta Platform Terms, https://developers.facebook.com/terms/ | 2026-12-08 |
| S2 | Meta Developer Policies, https://developers.facebook.com/devpolicy/ | 2026-12-08 |
| S3 | Data Deletion Request Callback, https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback | 2026-12-08 |
| S4 | Access levels, https://developers.facebook.com/docs/graph-api/overview/access-levels/, and permissions reference, https://developers.facebook.com/docs/permissions | 2026-12-08 |
| S5 | Pages API posts, https://developers.facebook.com/docs/pages-api/posts | 2026-12-08 |
| S6 | App Review screen recordings, https://developers.facebook.com/docs/app-review/submission-guide/screen-recordings | 2026-12-08 |
| S7 | Facebook logo brand resources, https://www.meta.com/brand/resources/facebook/logo/ | 2026-12-08 |

## Change log

| Date | Change |
|---|---|
| 2026-12-08 | Report created while Facebook is built but off. Found G-01 to G-07. |
| 2026-12-08 | Data deletion and deauthorize callbacks added (G-01 fixed; owner pastes the URLs). Disconnect calls `DELETE /me/permissions` (G-03 fixed). Evidence lines updated for the changed `socialOAuth.ts`, `mailHandler.ts` and `oauthNetwork.ts`. |
| 2026-12-08 | People who manage several Pages choose one; only that Page's token reaches the device (G-02 fixed). `socialOAuth.ts` line references updated. |
| 2026-12-10 | Agents can reach Facebook through the person's device (ADR 0048): the server now keeps the connected handle and profile link and the actions agents queue, never a key; the person's app signs each action. Rows added to *What Open Media accesses and keeps*. |

# Outlook compliance report

| | |
|---|---|
| **Connection** | Outlook (Microsoft 365 and Outlook.com mailboxes): syncing a person's inbox into Open Media's one inbox (read-only), and sending mail from their Outlook address when they choose Send |
| **How it connects** | Microsoft identity platform OAuth 2.0 authorization code flow with PKCE, `prompt=select_account`; delegated scopes `openid email offline_access User.Read Mail.Read Mail.Send`; Microsoft Graph at `graph.microsoft.com` for listing, reading and sending mail. Refresh tokens rotate on every use and the new one is stored. |
| **Developer app** | Not created yet. Planned: a multitenant app registration (work, school and personal Microsoft accounts) in Microsoft Entra, registered with a work account in Open Media's own tenant, publisher-verified; redirect `https://api.openmedia.site/v1/mail-oauth/outlook/callback` (the API origin the app calls, `scripts/build-web-production.ts:20`; the route is `GET /v1/mail-oauth/outlook/callback`, `:163`) |
| **Secrets** | `MICROSOFT_MAIL_CLIENT_ID`, `MICROSOFT_MAIL_CLIENT_SECRET`: to be Cloudflare Worker secrets on `convo-mail-sync`, with the source of truth in Infisical (OpenMedia → Production → `/worker`). Refresh tokens are encrypted with `MAIL_CREDENTIALS_KEY`, the same key as IMAP passwords. Not set today. Client secrets expire (24 months at most), so renewal goes in the calendar. |
| **Status** | Built, off (no app). The code is in `services/mail-sync/src/mailOAuth.ts`, `services/mail-sync/src/mailHandler.ts` (`/v1/mail-oauth/...`), `src/connectors/mailOAuthFlow.ts` and migration `20261208120000_mail_oauth_accounts.sql`. `GET /v1/mail-oauth/status` reports `"outlook": false` until the two secrets are set, and Settings shows the "Connect Outlook" button only when it is true. Outlook.com can be connected today through IMAP where Microsoft still allows it. |
| **Last reviewed** | 2026-12-08 by Claude Code for the owner |
| **Next review** | Before Outlook OAuth is turned on, then 2027-06-08 |
| **Related ADRs** | [0047](../adrs/0047-gmail-and-outlook-sign-in.md); [0025](../adrs/0025-continuous-mail-delivery.md) |

## Summary

The design fits the Microsoft APIs Terms of Use. The API is used to sync mail, which the terms allow, with the minimum delegated permissions (no `Mail.ReadWrite`). The client secret stays on the server, the rotating refresh token is encrypted at rest, and sending happens only when the person acts. Before Outlook is turned on, the owner must complete publisher verification (OL-09). Without it, most work and school tenants will block people from consenting to a new multitenant app. The privacy statement now links to Microsoft's consent pages so people can revoke access (OL-07); the owner still has to approve its wording. Stored mail must stay current, including deletions, but mail deleted in Outlook stays in Open Media (OL-05, code), and that needs fixing first. No Microsoft logo is used anywhere (OL-15).

## What Open Media accesses and keeps

| Data | Why | Where it lives | How long | How it is deleted |
|---|---|---|---|---|
| OAuth refresh token (rotating, about 90 days, renewed on each use) and the current access token (about an hour) | To sync the inbox and send on the person's behalf | `private.mail_accounts.encrypted_secret`, both encrypted together with AES-256-GCM under `MAIL_CREDENTIALS_KEY`, replaced on every refresh. The access token is reused until a minute before it expires. Neither is ever returned to an app. | Until the person removes the mailbox or deletes their account, or the token lapses or is revoked at Microsoft | Removing the mailbox deletes the row; account deletion deletes the row (cascade). Microsoft has no revoke endpoint for apps; the person revokes at Microsoft. |
| Mailbox address (from `User.Read` and the ID token) | Names the mailbox and the sender | `private.mail_accounts.email` | Same as the token | Same as the token |
| Inbox messages: subject, sender, recipients, date, plain-text body, Message-ID | The one inbox, search, replies, Open Media AI summaries when asked | `private.mail_messages`, readable only by the owner | Until the mailbox is removed or the account deleted | Removing the mailbox deletes them (cascade); account deletion deletes them (cascade) |
| Attachments | Opening attachments in the inbox | Supabase Storage bucket `mail-attachments`, in the owner's folder; metadata in `private.mail_attachments` | Same as messages | Removing the mailbox deletes the folder and rows; account deletion deletes the folder and rows |
| Calendar, contacts, OneDrive, Teams, directory data | Not accessed | — | — | — |

## Requirements matrix

Sources are listed with IDs (S1…) under Sources. All were read on 2026-12-08.

| ID | Requirement | Source | How Open Media complies | Evidence | Status |
|---|---|---|---|---|---|
| OL-01 | Email APIs may be used only to sync or back up mail, unless the customer expressly grants more | S1 §3(c) | Open Media syncs the inbox and sent mail, and sends only with the person's `Mail.Send` consent, which Microsoft shows them | `services/mail-sync/src/mailOAuth.ts:258` (`syncMailApi`), `:280` (`sendMailApi`) | Complies |
| OL-02 | Request only the minimum data and permissions | S1 §3(b)5 | `Mail.Read` (not `Mail.ReadWrite`), `Mail.Send`, `User.Read` and `offline_access`, all delegated. No application permissions, so Open Media can reach only the signed-in person's mailbox. | `services/mail-sync/src/mailOAuth.ts:34-36` (`mailOAuthScopes`); test "consent URLs ask for the least scopes, use PKCE, and come back to the server" in `services/mail-sync/src/mailOAuth.test.ts` | Complies |
| OL-03 | No use of API data, including derived data, for advertising or marketing; no reselling | S1 §3(b)12, §3(b)14 | No ads, no selling and no AI training. Feed is never ranked on private messages. | `services/mail-sync/src/agentSite.ts:483`, `:500` | Complies |
| OL-04 | Get the person's consent, and get it again if the processing changes | S1 §5(a) | Microsoft's consent screen lists the permissions. Mail goes to an AI model or an agent only when the person asks. The privacy page says so; the connect screen doesn't yet. | `services/mail-sync/src/aiChat.ts:221`; `services/mail-sync/src/agentApi.ts:2013`; `services/mail-sync/src/agentSite.ts:500`; connect screen `src/connectors/mailOAuthFlow.ts:16` | Partial (G-02) |
| OL-05 | Keep stored data current, including deletions | S1 §5(b) | New inbox and sent mail is added on each sync, after the cursor. Mail deleted in Outlook stays in Open Media's copy until the mailbox is removed. | `services/mail-sync/src/mailOAuth.ts:258` (`syncMailApi`, no delta query) | Gap (G-03) |
| OL-06 | Delete all data when the person abandons or uninstalls the app, closes their account, or abandons it | S1 §5(c) | Removing the mailbox and deleting the Open Media account delete all of it. Nothing deletes a mailbox whose token has lapsed for a long time. | `services/mail-sync/src/supabaseRestRepository.ts:88-91`; `supabase/migrations/20260809205649_mail_sync.sql:8`, `:23-24`; `src/data/openMediaService.ts:159-168` | Partial (G-04) |
| OL-07 | A privacy statement as protective as Microsoft's; if Microsoft doesn't provide the sign-in UI, link to `https://account.live.com/consent/Manage` and `https://myapps.microsoft.com` so people can revoke | S1 §5(d)–(e) | `/privacy` has a "Connected email" section covering Outlook (what is read and sent, storage, who reads it, deletion) with links to `https://account.live.com/consent/Manage` and `https://myapps.microsoft.com`. Microsoft provides the sign-in UI here (its own consent page), so the links are an extra. | `agentSite.ts:494-502`, revocation links `:501` | Complies (fixed 2026-12-08; owner approves the wording) |
| OL-08 | Reasonable security; report vulnerabilities and data breaches to Microsoft (`secure@microsoft.com`) | S1 §4 | Refresh token encrypted with AES-256-GCM under a Worker-secret key; rotated tokens are written through an owner-checked function that only touches the person's own OAuth mailboxes; the client secret is only on the server. No breach-reporting step names Microsoft yet. | `services/mail-sync/src/crypto.ts:3-11`; `supabase/migrations/20261208120000_mail_oauth_accounts.sql:41-64`; `services/mail-sync/src/supabaseRestRepository.ts:84` (`updateSecret`); test `supabase/tests/open_media_mail_oauth_test.sql` | Partial (G-05) |
| OL-09 | Publisher verification: a verified Microsoft AI Cloud Partner Program (Partner One) ID, an app registered with a work account, a verified publisher domain. Without it, risk-based step-up consent (on by default) stops users consenting to most new multitenant apps. | S2; S3 | Not started | — | Gap (G-06) |
| OL-10 | User consent: delegated `Mail.Read`, `Mail.Send`, `User.Read` and `offline_access` can be consented to by users unless the tenant restricts it; Microsoft recommends tenants allow user consent only for verified publishers | S3; S4 | Depends on OL-09. Where a tenant requires admin consent, the person sees Microsoft's admin-approval message and Open Media should explain it. | Not handled: a refused consent comes back as a generic "didn't finish signing in" message (no `AADSTS90094` or `admin_consent_required` case in `mailOAuth.ts` or `mailOAuthFlow.ts`) | Unclear (G-07) |
| OL-11 | Don't circumvent limits; Outlook allows 10,000 requests per 10 minutes and 4 concurrent requests per app and mailbox | S1 §3(b)7; S5 | At most 20 messages listed per folder (inbox and sent items) per sync, already stored messages skipped before download (Graph returns the Message-ID in the list), syncs rate limited per mailbox | `services/mail-sync/src/mailOAuth.ts:186` (`apiSyncLimit`), `:203`, `:258`; `services/mail-sync/src/mailHandler.ts:263`; test "Outlook sync skips mail already stored before downloading it" | Complies |
| OL-12 | Refresh tokens replace themselves on every use; Microsoft doesn't revoke old ones, so apps should discard them | S6 | Each refresh stores the new token and overwrites the old one | `supabase/migrations/20261208120000_mail_oauth_accounts.sql:41-64` (`open_media_update_mail_secret`); `services/mail-sync/src/mailOAuth.ts:155` (`accessToken` returns `changed`); `services/mail-sync/src/mailHandler.ts:469-472` (`oauthToken`); test "a fresh access token is reused; an old one is refreshed and Microsoft’s rotated token kept" | Complies |
| OL-13 | Let people withdraw access | S1 §5(e); S6 | Removing the mailbox deletes the stored token. Microsoft offers no per-app revoke endpoint for delegated tokens, so revocation is the person's step at Microsoft (links in G-01). | `supabaseRestRepository.ts:88-91`; `services/mail-sync/src/mailOAuth.ts:167` (`revokeMailGrant` makes no call for Outlook); revocation links on `/privacy` `services/mail-sync/src/agentSite.ts:501` | Complies (fixed 2026-12-08) |
| OL-14 | Send only as the person intends | S1 §5(a) | In the app, mail is sent only when the person taps Send. Open Media AI never sends. Agents have a `send_email` tool that tells them to confirm with the person first, but Open Media doesn't enforce it. | Send route `services/mail-sync/src/mailHandler.ts:324-335`; `aiChat.ts:224`; `agentApi.ts:2013` | Partial (G-08) |
| OL-15 | Branding: "Sign in with Microsoft" buttons use the unaltered Microsoft logo; say "work or school account", not "business account" (Microsoft calls these recommendations) | S7 | No Microsoft logo appears anywhere. The "Connect Outlook" button uses a neutral mail icon and says "Sign in with your Microsoft account · Outlook, Hotmail, Live and Microsoft 365", and the Outlook tile in Settings → Connections uses the same mail icon. | `src/ui/SettingsView.tsx:240`, `:241`, `:245`; `src/ui/NetworkMark.tsx:20` (used by `src/ui/ConnectionsOverview.tsx:47`) | Complies (fixed 2026-12-08) |
| OL-16 | On termination, stop using the APIs and delete data as the customer instructs | S1 §10(b) | Removing the two Worker secrets stops all access; stored mail is deleted when people remove mailboxes or their account | — | Complies |

## Gaps and remediation

| ID | Gap | Fix | Owner | Due | Done |
|---|---|---|---|---|---|
| G-01 | No Outlook section or Microsoft revocation links on the privacy page (OL-07, OL-13) | Add the shared "Gmail and Outlook" section to `/privacy` (see Gmail G-01) with links to `https://account.live.com/consent/Manage` and `https://myapps.microsoft.com`, and show the same links when the person removes an Outlook mailbox | Engineering (text), owner (approve) | Before Outlook OAuth is turned on | Fixed 2026-12-08 on `/privacy`. Still open: the owner approves the wording, and the remove confirmation in Settings doesn't show the links yet. |
| G-02 | AI and agent reading of mail not disclosed on the connect screen or privacy page (OL-04) | Disclose with G-01, and keep both features started only by the person | Engineering (text) | With G-01 | |
| G-03 | Mail deleted in Outlook stays in Open Media (OL-05) | **Code.** Use Graph delta queries (`/me/mailFolders/inbox/messages/delta`), which report removed messages, and delete them from `private.mail_messages`; same idea for Gmail and IMAP | Engineering | Before Outlook OAuth is turned on | |
| G-04 | No deletion of mailboxes that stay disconnected (OL-06) | **Code.** When an OAuth mailbox has been in `error` (token lapsed or revoked) for 90 days, tell the person, then delete its mail and token after 30 more days unless they reconnect | Engineering | 2027-03-31 | |
| G-05 | Breach process doesn't name Microsoft (OL-08) | Add `secure@microsoft.com` (and Google's equivalent) to the incident checklist in `SECURITY.md` | Owner | Before Outlook OAuth is turned on | |
| G-06 | No publisher verification (OL-09) | Join the Microsoft AI Cloud Partner Program to get a Partner One ID, register the app with a work account in Open Media's tenant, verify `openmedia.site` as the publisher domain, and mark the app publisher-verified | Owner | Before Outlook OAuth is turned on | |
| G-07 | Admin-consent outcome not handled clearly (OL-10) | **Code.** When Microsoft returns `AADSTS90094` or `admin_consent_required`, say in plain words that the person's organisation must approve Open Media, and link to Microsoft's admin consent URL | Engineering | Before Outlook OAuth is turned on | |
| G-08 | Agent sends aren't confirmed by Open Media itself (OL-14) | **Code.** Same change as Gmail G-06: agent `send_email` from an OAuth mailbox needs the person's approval in the app | Engineering | Before Outlook OAuth is turned on | |
| G-09 | Microsoft glyph from an icon font (OL-15) | Use a plain lettermark or text for Outlook in Settings, or Microsoft's own sign-in button asset on the connect screen. The Settings → Email button is done (mail icon); what remains is the `'microsoft-graph': 'logo-microsoft'` entry in `src/ui/NetworkMark.tsx` that the Connections tiles use. | Engineering | Before Outlook OAuth is turned on | Fixed 2026-12-08 |
| G-10 | Evidence cells marked "pending code" | Fill the `file:line` references when `mailOAuth.ts` and its routes are merged | Engineering | When the code is merged | Fixed 2026-12-08 |

## Answers to common questions

**What Outlook data does Open Media access?** Messages in the person's mailbox (read-only, `Mail.Read`), permission to send as them (`Mail.Send`), their basic profile to name the mailbox (`User.Read`), and `offline_access` so sync continues. It doesn't change or delete mail and doesn't touch calendar, contacts, files or Teams. (OL-02)

**Is the data stored, and where?** Yes: messages and attachments are stored in Open Media's database and storage so the inbox and search work, private to the person. The refresh token is encrypted with AES-256-GCM and replaced every time Microsoft rotates it. (OL-08, OL-12)

**Is Outlook data used for ads or sold?** No. (OL-03)

**Does Open Media send mail without me?** No. Mail is sent when you tap Send. Agents you connect are told to ask you first, and Open Media will require your approval for agent sends before Outlook is turned on. (OL-14)

**How do I disconnect and revoke access?** Remove the mailbox in Settings: that deletes the stored mail, attachments and token. To revoke Open Media at Microsoft too, use https://account.live.com/consent/Manage (personal accounts) or https://myapps.microsoft.com (work or school accounts). (OL-13)

**Why might my organisation have to approve Open Media?** Many organisations allow people to approve only verified apps, or need an administrator for any new app. Open Media will be publisher-verified before launch. (OL-09, OL-10)

## Sources

| ID | Source | Read |
|---|---|---|
| S1 | Microsoft APIs Terms of Use, https://learn.microsoft.com/en-us/legal/microsoft-apis/terms-of-use | 2026-12-08 |
| S2 | Publisher verification, https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview | 2026-12-08 |
| S3 | Configure user consent, https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-user-consent; risk-based step-up consent, https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-risk-based-step-up-consent | 2026-12-08 |
| S4 | Microsoft Graph permissions reference, https://learn.microsoft.com/en-us/graph/permissions-reference | 2026-12-08 |
| S5 | Microsoft Graph throttling limits (Outlook service limits), https://learn.microsoft.com/en-us/graph/throttling-limits | 2026-12-08 |
| S6 | Refresh tokens in the Microsoft identity platform, https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens | 2026-12-08 |
| S7 | Branding guidelines for applications, https://learn.microsoft.com/en-us/entra/identity-platform/howto-add-branding-in-apps | 2026-12-08 |

## Change log

| Date | Change |
|---|---|
| 2026-12-08 | Report written from the design while the code is in progress. Found G-01 to G-10. |
| 2026-12-08 | Code written: every "pending code" cell now cites `mailOAuth.ts`, `mailHandler.ts`, `supabaseRestRepository.ts` `updateSecret`, the migration and tests (G-10 fixed). Privacy page "Connected email" section with Microsoft's revocation links (G-01 fixed on `/privacy`; owner approves the wording). Settings button uses a mail icon, but the Connections tile still uses the Microsoft glyph (G-09 narrowed, still open). OL-10 recorded as not handled in code (G-07). |
| 2026-12-08 | The Outlook tile in Settings → Connections now uses the mail icon, so no Microsoft logo appears anywhere (G-09 fixed). |

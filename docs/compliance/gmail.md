# Gmail compliance report

| | |
|---|---|
| **Connection** | Gmail: syncing a person's inbox into Open Media's one inbox (read-only), and sending mail from their Gmail address when they choose Send |
| **How it connects** | Google OAuth 2.0 authorization code flow for web server apps, with PKCE, `access_type=offline`, `prompt=consent`, `include_granted_scopes=false`; scopes `openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send`; Gmail API at `gmail.googleapis.com` for listing, reading and sending; `https://oauth2.googleapis.com/revoke` on disconnect |
| **Developer app** | Not created yet. Planned: a Google Cloud project for Open Media with an OAuth client (web application) and an external OAuth consent screen, owned by the owner's Google account; redirect `https://api.openmedia.site/v1/mail-oauth/gmail/callback` (the API origin the app calls, `scripts/build-web-production.ts:20`; the route is `GET /v1/mail-oauth/gmail/callback`, `:163`) |
| **Secrets** | `GOOGLE_MAIL_CLIENT_ID`, `GOOGLE_MAIL_CLIENT_SECRET`: to be Cloudflare Worker secrets on `convo-mail-sync`, with the source of truth in Infisical (OpenMedia → Production → `/worker`). Refresh tokens are encrypted with `MAIL_CREDENTIALS_KEY`, the same key as IMAP passwords. Not set today. |
| **Status** | Built, off (no app). The code is in `services/mail-sync/src/mailOAuth.ts`, `services/mail-sync/src/mailHandler.ts` (`/v1/mail-oauth/...`), `src/connectors/mailOAuthFlow.ts` and migration `20261208120000_mail_oauth_accounts.sql`. `GET /v1/mail-oauth/status` reports `"gmail": false` until the two secrets are set, and Settings shows the "Connect Gmail" button only when it is true. Gmail can be connected today through IMAP with an app password. |
| **Last reviewed** | 2026-12-08 by Claude Code for the owner |
| **Next review** | Before Gmail OAuth is turned on, then every 12 months with the security assessment |
| **Related ADRs** | [0047](../adrs/0047-gmail-and-outlook-sign-in.md); [0025](../adrs/0025-continuous-mail-delivery.md) |

## Summary

The design fits Google's API Services User Data Policy: the server holds the client secret, the refresh token is encrypted at rest, mail is used only for the person's own inbox and search, nothing is used for ads, and sending happens only when the person acts. Gmail can't be turned on for real users until three owner steps are done. `gmail.readonly` is a restricted scope, so the app needs restricted-scope verification (GM-07). Because Open Media stores Gmail data on its servers, it also needs a CASA security assessment from a Google-approved assessor, repeated every 12 months (GM-08). And the OAuth consent screen and domain must be verified (GM-09). The privacy page now has a "Connected email" section with Google's Limited Use statement word for word and the revocation links (GM-05, GM-06); the owner still has to approve its wording. It says that agents and Open Media AI read mail only when the person uses them, but the connect screen doesn't yet (GM-02). No Google logo is used anywhere (GM-16). Agent sends aren't yet confirmed by Open Media itself (GM-12), and mail deleted in Gmail stays in Open Media (GM-14).

## What Open Media accesses and keeps

| Data | Why | Where it lives | How long | How it is deleted |
|---|---|---|---|---|
| OAuth refresh token and the current access token (about an hour) | To sync the inbox and send on the person's behalf | Open Media's database (`private.mail_accounts.encrypted_secret`), encrypted together with AES-256-GCM under `MAIL_CREDENTIALS_KEY`, the same as IMAP passwords. The access token is reused until a minute before it expires, then replaced. Neither is ever returned to an app. | Until the person removes the mailbox or deletes their account, or Google ends the grant | Removing the mailbox deletes the row and revokes the grant at Google; account deletion deletes the row (cascade) |
| Gmail address | Names the mailbox and the sender | `private.mail_accounts.email` | Same as the token | Same as the token |
| Inbox messages: subject, sender, recipients, date, plain-text body, Message-ID | The one inbox, search, replies, Open Media AI summaries when asked | `private.mail_messages`, readable only by the owner through row-level security and owner-checked functions | Until the mailbox is removed or the account deleted | Removing the mailbox deletes them (cascade); account deletion deletes them (cascade) |
| Attachments | Opening attachments in the inbox | Supabase Storage bucket `mail-attachments`, in the owner's folder; metadata in `private.mail_attachments` | Same as messages | Removing the mailbox deletes the folder and rows; account deletion deletes the folder and rows |
| Sent mail | Shows the person's own replies in the thread | Same as inbox messages | Same | Same |
| Labels, drafts, contacts, settings, other Google data | Not accessed | — | — | — |

## Requirements matrix

Sources are listed with IDs (S1…) under Sources. All were read on 2026-12-08.

| ID | Requirement | Source | How Open Media complies | Evidence | Status |
|---|---|---|---|---|---|
| GM-01 | Limited Use 1: use the data only to provide or improve user-facing features that are prominent in the app's interface | S1 (Limited Use) | Mail is used to show the person's inbox, search it, reply, and summarise it when the person asks Open Media AI. Feed ranking never uses private messages. | `services/mail-sync/src/agentSite.ts:480`, `:483`, `:500` (privacy page); `services/mail-sync/src/aiChat.ts:221` | Complies |
| GM-02 | Limited Use 2: no transfers except to provide user-facing features with the person's consent, for security, for law, or in a merger with consent | S1 (Limited Use) | Mail goes to an AI provider only when the person asks Open Media AI about their inbox: the built-in model or the provider of their own key. Agents the person connects through MCP can read mail (`list_email`) because the person signed them in. Both are user-facing and the person's choice. The privacy page says so ("only you, and the agents and Open Media AI features you choose to use on your own mail"); the connect screen doesn't yet. | `aiChat.ts:221`, `:224`; `services/mail-sync/src/agentApi.ts:2013`; `src/domain/agentParity.ts:118`; `services/mail-sync/src/agentSite.ts:500`; connect screen text `src/connectors/mailOAuthFlow.ts:15` | Partial (G-04) |
| GM-03 | Limited Use 3: no humans reading the data, except with the person's agreement for specific messages, for security, for law, or aggregated for internal operations | S1 (Limited Use) | Mail is in the `private` schema, readable only through owner-checked functions with the person's session. No admin or support tool reads mail. The privacy page says people at Open Media don't read mail except with permission, for security or by law, but there is no written internal access rule yet. | `supabase/migrations/20260809205649_mail_sync.sql:21-35`; `services/mail-sync/src/mailHandler.ts:220-221`; `services/mail-sync/src/agentSite.ts:500` | Partial (G-05) |
| GM-04 | Never transfer or use the data for ads, retargeting, credit decisions, or to data brokers | S1 (Limited Use) | No ads, no ad SDKs, no selling, no AI training. Feed is never ranked on private messages. | `agentSite.ts:483`, `:500`, `:511` | Complies |
| GM-05 | Publish the Limited Use disclosure ("Open Media's use and transfer of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements") on the homepage or in the privacy policy | S1; S4 (FAQ) | `/privacy` has a "Google API Services" line with Google's sentence word for word ("use and transfer to any other app of information received from Google APIs"), linking the policy | `agentSite.ts:502` (`https://openmedia.site/privacy`) | Complies (fixed 2026-12-08; owner approves the wording) |
| GM-06 | A privacy policy that fully documents what the app does with Google user data, listed in the OAuth client, with accurate in-product notices | S1 (privacy policies, accurate representation); S6 §3.d | The privacy page's "Connected email" section says what is read and sent (with the scope names), where it is kept and that the token is encrypted, who reads it (the person, and the agents and AI features they use), that it is never used for ads, sale, ranking or AI training, and how disconnecting deletes it and revokes at Google, with a link to Google's permissions page. The approval prompt says what Open Media can and can't do. | `agentSite.ts:494-502`; `src/connectors/mailOAuthFlow.ts:15` | Complies (fixed 2026-12-08; owner approves the wording) |
| GM-07 | Restricted-scope verification: `gmail.readonly` is restricted, `gmail.send` is sensitive; production apps need Google's review (about 6 weeks) | S2; S3 | Not started. Until then the app can only run in Testing mode: at most 100 test users, and refresh tokens that expire after 7 days. | — | Gap (G-02) |
| GM-08 | Annual security assessment: apps that store or transmit restricted-scope data on servers need a CASA assessment by a Google-approved assessor and a Letter of Assessment, repeated at least every 12 months | S1 (secure data handling); S2; S3; S4 | Not started. Open Media stores mail on its servers, so none of the exceptions applies. The assessor's fee is agreed with the assessor; Google charges nothing. | — | Gap (G-03) |
| GM-09 | Verify the OAuth consent screen: app name, logo, homepage, privacy policy URL, authorised domain owned by the developer | S3 | Not started (owner step with GM-07) | — | Gap (G-02) |
| GM-10 | Secure handling: data secure in transit and at rest; protect user information; notify where law requires | S1; S6 §3.b | Refresh token encrypted with AES-256-GCM (random 12-byte IV, auth tag) under a key held only as a Worker secret. All calls use HTTPS. Mail rows are in Supabase's encrypted-at-rest database, in the `private` schema with owner-only access. The client secret is only on the server. | `services/mail-sync/src/crypto.ts:3-11`, `:21-25`; `supabase/migrations/20261208120000_mail_oauth_accounts.sql:1-4`, `:41-64`; client secret used only in `services/mail-sync/src/mailOAuth.ts:135` and `:155`; refresh token encrypted before every write `services/mail-sync/src/mailHandler.ts:253`, `:469-472`; database test `supabase/tests/open_media_mail_oauth_test.sql` | Complies (to be tested by the assessment) |
| GM-11 | Request only the scopes needed | S1 (request relevant permissions); S2 | `gmail.readonly` (the narrowest scope that can read message bodies) and `gmail.send` (send only, no access to existing mail beyond reading). No `gmail.modify`, labels, drafts or full `mail.google.com`. `include_granted_scopes=false`. | `services/mail-sync/src/mailOAuth.ts:34-35` (`mailOAuthScopes`), `:66`, `:77` (`mailAuthorizeURL`, PKCE S256); test `services/mail-sync/src/mailOAuth.test.ts` ("consent URLs ask for the least scopes, use PKCE, and come back to the server") | Complies |
| GM-12 | Send only as the person intends | S1 (accurate representation, user-facing features) | In the app, mail is sent only when the person taps Send. Open Media AI never sends. Agents have a `send_email` tool whose description tells them to confirm recipients and text with the person first, but Open Media doesn't enforce that confirmation. | Send route `services/mail-sync/src/mailHandler.ts:324-335` (`sendMailApi`, `services/mail-sync/src/mailOAuth.ts:280`); `aiChat.ts:224`; `agentApi.ts:2013` | Partial (G-06) |
| GM-13 | Let people disconnect, revoke and delete | S1; S5 (revoke) | Removing the mailbox deletes its files and rows, including the encrypted token, and revokes the grant at Google (best effort, `POST https://oauth2.googleapis.com/revoke`). Account deletion removes every mailbox. | `services/mail-sync/src/supabaseRestRepository.ts:88-91`; `supabase/migrations/20260809205649_mail_sync.sql:8`, `:23-24`; `supabase/migrations/20261017120000_mail_attachments.sql:35-36`; `src/data/openMediaService.ts:159-168`; revocation `services/mail-sync/src/mailOAuth.ts:167-169` (`revokeMailGrant`), called from `DELETE /v1/mail-accounts/{id}` at `services/mail-sync/src/mailHandler.ts:450`; test "disconnecting Gmail revokes the grant; Outlook has nothing to call" | Complies |
| GM-14 | Keep the stored copy accurate; no permanent copies beyond what the feature needs | S6 §5.e | New inbox and sent mail is added on each sync, after the cursor (`a1.<seconds>`). Mail the person deletes in Gmail stays in Open Media's copy until they remove the mailbox. | `services/mail-sync/src/mailOAuth.ts:258` (`syncMailApi`), `:176` | Partial (G-07) |
| GM-15 | Stay within Gmail API quotas (6,000 units per minute per user; `messages.get` 20 units, `messages.send` 100) | S7 | At most 20 messages are listed per folder (inbox and sent) per sync, only mail after the cursor is listed (Gmail's list has no Message-IDs, so a message in the cursor's own second can be fetched again and is then dropped as a duplicate), and syncs are rate limited per mailbox | `services/mail-sync/src/mailOAuth.ts:186` (`apiSyncLimit`), `:258`; `services/mail-sync/src/mailHandler.ts:263` | Complies |
| GM-16 | Follow Google's brand rules; the "G" logo is used only full-colour and unaltered, and only in approved sign-in buttons; other uses need consent | S8; S6 §6.b–c | No Google logo appears anywhere. The "Connect Gmail" button uses a neutral mail icon and the words "Sign in with your Google account", and the Gmail tile in Settings → Connections uses the same mail icon. | `src/ui/SettingsView.tsx:240`, `:245`; `src/ui/NetworkMark.tsx:19` (used by `src/ui/ConnectionsOverview.tsx:47`) | Complies (fixed 2026-12-08) |
| GM-17 | Testing-mode limits: refresh tokens expire after 7 days; 100 test users | S5 (refresh token expiration) | Until verification, only test users can connect, and each must reconnect weekly | — | Not applicable until launch; see G-02 |

## Gaps and remediation

| ID | Gap | Fix | Owner | Due | Done |
|---|---|---|---|---|---|
| G-01 | No Gmail section and no Limited Use statement on the privacy page (GM-05, GM-06) | Add a "Gmail and Outlook" section to `/privacy` in `services/mail-sync/src/agentSite.ts`: what is read and stored, why, retention, AI and agent use, deletion and revocation, and Google's Limited Use sentence word for word. Put a short notice and a privacy link on the connect screen. | Engineering (text), owner (approve) | Before submitting for verification | Fixed 2026-12-08: "Connected email" section on `/privacy` and the approval notice. Still open: the owner approves the wording, and the connect screen has no privacy link yet. |
| G-02 | No restricted-scope or consent-screen verification (GM-07, GM-09) | Create the Google Cloud project, verify `openmedia.site` in Search Console, fill the consent screen, record the demo video of the scopes in use, and submit | Owner | Before Gmail OAuth is turned on | |
| G-03 | No CASA security assessment (GM-08) | Choose a Google-approved CASA assessor, run the assessment against the Worker and database (scope: `services/mail-sync`, Supabase), fix findings, get the Letter of Assessment, and put the renewal in the calendar 12 months later | Owner | Before Gmail OAuth is turned on; then every 12 months | |
| G-04 | AI and agent reading of mail not disclosed (GM-02) | Disclose in G-01's privacy section and on the connect screen; keep both features started only by the person | Engineering (text) | With G-01 | |
| G-05 | No written rule on staff access to mail (GM-03) | Write a short access policy (no one reads mail except for security or law, logged), and keep database access to the owner | Owner | Before submitting for verification | |
| G-06 | Agent sends aren't confirmed by Open Media itself (GM-12) | **Code.** For Gmail and Outlook mailboxes, make `send_email` from an agent return a confirmation link (or require a standing approval) that the person approves in the app before the mail goes out | Engineering | Before Gmail OAuth is turned on | |
| G-07 | Mail deleted in Gmail stays in Open Media (GM-14) | **Code.** During sync, list recent message IDs (`history.list` or `messages.list`) and delete stored messages that are gone from Gmail; same for IMAP and Outlook | Engineering | 2027-01-31 | |
| G-08 | Monochrome Google "G" used as the Gmail mark (GM-16) | Replace the glyph for `gmail` with a plain lettermark or text, with no Google logo. The Settings → Email button is done (mail icon); what remains is the `gmail: 'logo-google'` entry in `src/ui/NetworkMark.tsx` that the Connections tiles use. | Engineering | Before Gmail OAuth is turned on | Fixed 2026-12-08 |
| G-09 | Evidence cells marked "pending code" | Fill the `file:line` references when `mailOAuth.ts` and its routes are merged | Engineering | When the code is merged | Fixed 2026-12-08 |

## Answers to common questions

**What Gmail data does Open Media access?** Messages in the person's mailbox (read-only, `gmail.readonly`) and permission to send as them (`gmail.send`). It doesn't change labels, delete mail, read drafts or contacts, or touch other Google data. (GM-11)

**Is the data stored, and where?** Yes: messages and attachments are stored in Open Media's database and storage so the inbox and search work. They are private to the person, and the refresh token is encrypted with AES-256-GCM. (GM-10)

**Is Gmail data used for ads, sold or shared?** No. It is used only for the person's own inbox, search, replies and the summaries they ask for. It goes to an AI model or an agent only when the person asks. (GM-01, GM-02, GM-04)

**Does anyone at Open Media read my mail?** No. There is no tool for it, and access is limited to security and legal needs. (GM-03)

**Does Open Media send mail without me?** No. Mail is sent when you tap Send. Agents you connect are told to ask you first, and Open Media will require your approval for agent sends before Gmail is turned on. (GM-12)

**How do I disconnect and delete my data?** Remove the mailbox in Settings. That deletes the stored mail, attachments and token, and revokes Open Media's access at Google. You can also remove access at myaccount.google.com/permissions. (GM-13)

**Has the app been verified and assessed?** Not yet. Gmail through OAuth stays off until Google's restricted-scope verification and the CASA security assessment are complete. (GM-07, GM-08)

## Sources

| ID | Source | Read |
|---|---|---|
| S1 | Google API Services User Data Policy (Limited Use, secure data handling), https://developers.google.com/terms/api-services-user-data-policy | 2026-12-08 |
| S2 | Gmail API scopes (restricted and sensitive), https://developers.google.com/workspace/gmail/api/auth/scopes | 2026-12-08 |
| S3 | Restricted scope verification, https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification; security assessment, https://support.google.com/cloud/answer/13465431 | 2026-12-08 |
| S4 | OAuth app verification FAQ (Limited Use disclosure, assessment tiers and fees), https://support.google.com/cloud/answer/13463817 | 2026-12-08 |
| S5 | OAuth 2.0 for web server apps (offline access, revoke), https://developers.google.com/identity/protocols/oauth2/web-server; refresh token expiration, https://developers.google.com/identity/protocols/oauth2 | 2026-12-08 |
| S6 | Google APIs Terms of Service, https://developers.google.com/terms | 2026-12-08 |
| S7 | Gmail API usage limits, https://developers.google.com/workspace/gmail/api/reference/quota | 2026-12-08 |
| S8 | Google Sign-In branding guidelines, https://developers.google.com/identity/branding-guidelines | 2026-12-08 |

## Change log

| Date | Change |
|---|---|
| 2026-12-08 | Report written from the design while the code is in progress. Found G-01 to G-09. |
| 2026-12-08 | Code written: every "pending code" cell now cites `mailOAuth.ts`, `mailHandler.ts`, the migration and tests (G-09 fixed). Privacy page "Connected email" section with the Limited Use statement (G-01 fixed; owner approves the wording). Settings button uses a mail icon, but the Connections tile still uses the Google glyph (G-08 narrowed, still open). GM-02 and GM-03 updated for the new privacy text. |
| 2026-12-08 | The Gmail tile in Settings → Connections now uses the mail icon, so no Google logo appears anywhere (G-08 fixed). |

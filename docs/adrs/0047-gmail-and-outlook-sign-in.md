# ADR 0047: Gmail and Outlook by signing in with Google or Microsoft

- Status: **accepted; built, off** (2026-12-08). Not deployed. Neither developer app exists yet, so `GET /v1/mail-oauth/status` answers `false` for both and Settings doesn't show the sign-in buttons. No real Google or Microsoft account has been connected. Unit tests (`services/mail-sync/src/mailOAuth.test.ts`) and a database test (`supabase/tests/open_media_mail_oauth_test.sql`) cover the flow with fake providers.
- Compliance: [gmail.md](../compliance/gmail.md), [outlook.md](../compliance/outlook.md). Builds on [ADR 0025](0025-continuous-mail-delivery.md) (continuous mail delivery) and reuses the sign-in window and PKCE from [ADR 0033](0033-every-social-network-bluesky-mastodon-nostr-and-official-oauth.md).

## Context

Open Media's inbox reads any mailbox over IMAP or POP and sends over SMTP, with an app password the person creates at their provider. For the two largest providers that is the hard path. Google and Microsoft bury app passwords behind two-step verification, many work and school accounts don't allow them, and Microsoft no longer accepts passwords over IMAP for many Outlook.com and Microsoft 365 accounts. IMAP to Gmail also stalls in the Cloudflare Workers runtime, where sync runs.

Both providers offer an official API with OAuth: the Gmail API and Microsoft Graph. People sign in with the account they already have and approve Open Media on the provider's own page.

## Decision

1. **Two more mailbox kinds next to IMAP and POP.** A mailbox row's `protocol` can now be `gmail` or `outlook` (migration `20261208120000_mail_oauth_accounts.sql`). IMAP and POP mailboxes with app passwords are unchanged and remain the way to connect every other provider, and Gmail and Outlook too for anyone who prefers it.
2. **Least scopes.**
   - Gmail: `openid email gmail.readonly gmail.send`.
   - Microsoft: `openid email offline_access User.Read Mail.Read Mail.Send`, delegated only.
   - No `gmail.modify`, `Mail.ReadWrite` or full-mailbox scope. Open Media can't delete, move, label or mark mail at the provider, so read and unread state stays in Open Media, as it already does for POP.
3. **The server holds the secrets, because the server syncs.** Cross-posting (ADR 0033) keeps each person's token on their device and the server only passes posts through. Mail is different: sync runs on the Worker, on a timer and for every device, so the server must be able to get an access token on its own.
   - Open Media's client ID and secret are Worker secrets (`GOOGLE_MAIL_CLIENT_ID`, `GOOGLE_MAIL_CLIENT_SECRET`, `MICROSOFT_MAIL_CLIENT_ID`, `MICROSOFT_MAIL_CLIENT_SECRET`).
   - The person's refresh token, with the current access token, is encrypted with AES-256-GCM under `MAIL_CREDENTIALS_KEY` into `encrypted_secret`, exactly like an IMAP password. It is never returned to any app or agent.
4. **Connecting.**
   - The app makes the PKCE verifier and `state` on the device and asks `POST /v1/mail-oauth/{gmail|outlook}/authorize` for the consent URL (S256 challenge; Google with `access_type=offline`, `prompt=consent` and `include_granted_scopes=false`; Microsoft with `prompt=select_account`).
   - The provider redirects to `GET /v1/mail-oauth/{gmail|outlook}/callback`, which sends the person back into the app that started.
   - The app posts the code and verifier to `POST /v1/mail-oauth/{p}/token`. The server exchanges them with the client secret, reads the address from the provider, and saves or updates the mailbox. A grant without a refresh token is refused, because sync couldn't continue.
5. **Sync reads raw MIME through the same parser as IMAP.**
   - Gmail's `messages?labelIds=INBOX|SENT` and Graph's `mailFolders/inbox|sentitems/messages` list new mail. Each message is fetched as raw MIME (`format=raw`, `/$value`) and parsed by the IMAP code path (`mailparser`, sender verification, attachments, remote images), so it looks the same in the inbox.
   - The cursor is `a1.<seconds>`: the newest mail time seen. The next sync asks only for later mail (Gmail `after:`, Graph `receivedDateTime ge`, one second back so nothing in the same second is lost; duplicates are dropped on save).
   - Each sync lists at most 20 messages per folder. Graph's list includes the Message-ID, so stored mail is skipped before download.
   - API mailboxes answer at once instead of long-polling, and the app polls them on its usual timer.
6. **Sending** builds the same plain-text MIME message as SMTP and sends it with `messages/send` (Gmail) or `sendMail` with MIME (Graph). The same idempotency key as SMTP sending stops a retried send from going out twice.
7. **Token refresh.**
   - An access token is reused until a minute before it expires, then refreshed with the refresh token.
   - Microsoft rotates the refresh token on every refresh. The new one is stored through `open_media_update_mail_secret`, which rewrites only the signed-in person's own `gmail` or `outlook` mailbox and never an IMAP password.
   - A revoked or expired grant becomes "Your Gmail sign-in ended. Connect Gmail again in Settings → Email."
8. **Disconnecting.** Removing the mailbox deletes the row, the encrypted token, the stored mail and the attachments, as for IMAP. For Gmail, the Worker first revokes the grant at `https://oauth2.googleapis.com/revoke` (best effort). Microsoft has no per-app revoke endpoint for delegated tokens, so the privacy page links to Microsoft's consent pages.
9. **Agents** can't start this sign-in, because it needs the person in a browser window (`agentParity.ts`, reason `secret`). Once connected, agents read and send with the existing `list_email` and `send_email` tools.

## Consequences

- Gmail and Outlook connect with one sign-in instead of an app password, and Gmail sync no longer depends on IMAP in the Workers runtime.
- Open Media now stores tokens that can read a whole mailbox, which raises the stakes of a server breach. They are encrypted like IMAP passwords and only the Worker can decrypt them.
- **Owner steps before turning either on:**
  - Google: create the Google Cloud project and OAuth client, verify the domain and consent screen, and pass restricted-scope verification for `gmail.readonly`. Because Open Media stores Gmail data on its servers, it also needs a CASA security assessment by a Google-approved assessor, repeated every 12 months. Until verification, only up to 100 listed test users can connect, and their refresh tokens expire after 7 days.
  - Microsoft: register a multitenant app in Microsoft Entra and complete publisher verification. Without it, most work and school tenants block people from consenting.
  - Register the callback URL on every API origin the apps call. The web app calls `https://api.openmedia.site` (`scripts/build-web-production.ts`); the phone apps' origin comes from the EAS environment.
  - Then set the four Worker secrets. Nothing else changes: the buttons appear when `/v1/mail-oauth/status` says the provider is set up.
- Google's Limited Use rules apply: the privacy page carries Google's statement word for word, and mail is never used for ads, sold, used to rank the feed or used to train models. The owner approves that wording.
- Known gaps, tracked in the compliance reports: mail deleted at the provider stays in Open Media's copy; agent sends aren't confirmed by Open Media itself; Microsoft's admin-consent error isn't explained in plain words; and the Settings → Connections tiles still draw the Google and Microsoft glyphs.
- Read state can't be synced back to the provider without a write scope (`gmail.modify`, `Mail.ReadWrite`). That is deliberate: it keeps the scopes narrow and avoids a harder review.

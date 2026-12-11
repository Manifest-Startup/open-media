# Nostr compliance report

| | |
|---|---|
| **Connection** | Nostr: reading newest public notes from public relays into Feed, and publishing notes, replies, reactions and reposts signed by the person's own signer |
| **How it connects** | NIP-01 over WebSocket to public relays (`relay.damus.io`, `nos.lol`, `relay.primal.net`, `relay.nostr.band`; NIP-50 search on `relay.nostr.band` and `search.nos.today`). Signing never happens with the person's secret key in Open Media: a NIP-07 browser extension on the web, or a NIP-46 remote signer ("Nostr Connect": Amber, Primal, nsec.app and others) through `relay.nsec.app`, `relay.damus.io` and `nos.lol` |
| **Developer app** | None (open protocol, no central operator) |
| **Secrets** | None on the server. For NIP-46, a random connection key made on the device, which can only talk to the signer. |
| **Status** | Built: reading on; posting available to anyone who connects a signer (ADR 0033) |
| **Last reviewed** | 2026-12-10 by Claude Code for the owner |
| **Next review** | 2027-06-08, or sooner if the NIPs Open Media uses change or a default relay changes its policy |
| **Related ADRs** | [0033](../adrs/0033-every-social-network-bluesky-mastodon-nostr-and-official-oauth.md) |

## Summary

Nostr has no company, developer terms or central rules: the requirements are the NIPs (protocol specs) and each relay's own policy, published through NIP-11. Open Media meets the most important one: it never sees or stores the person's secret key, and it verifies every signature it reads or gets back. Gaps: Open Media publishes to and reads from its own fixed relays instead of the person's relay list (NO-07, code); deleting an Open Media post doesn't send a NIP-09 deletion request, and Feed doesn't hide notes with one (NO-08, code); notes in Feed can't be reported (NO-10, code); and the default relays' own policies haven't been checked (NO-11, owner). The NIP-46 connection key is now encrypted on the web (NO-05), though it isn't yet tied to the Open Media account that made it (G-06).

## What Open Media accesses and keeps

| Data | Why | Where it lives | How long | How it is deleted |
|---|---|---|---|---|
| The connected Nostr account's handle and profile link, and whether new posts go there by default | So the person's own agents can see which networks they connected (ADR 0048). Never a key, token or password. | `network_connections` on Open Media's server, readable only by the person (row-level security) | Until they disconnect Nostr or delete their account | Deleted on disconnect; deleted with the account |
| Actions the person's agents queued for Nostr (a post's text to cross-post, or the Nostr post to like, reshare or reply to, and the result) | So the person's Open Media app can sign them with the key on their device (ADR 0048); the server cannot sign anything | `network_actions` on Open Media's server, readable only by the person | Kept with the account so the person and their agents can see what was done; pending ones expire unrun after 7 days | Deleted with the account; included in the data export |
| Public kind 1 notes and kind 0 profiles from relays | To show Nostr in Feed, search and profiles | In memory on the person's device (profiles in a small in-memory cache); never sent to or stored on Open Media's server | Until the app reloads | Not stored; each load reads the relays again |
| Person's public key and display name | Shows which account is connected | The person's device: Keychain/Keystore on phones; on the web, encrypted (AES-GCM, non-extractable key in IndexedDB) | Until disconnect, sign-out or account deletion | Disconnect, sign-out and account deletion remove it |
| NIP-46 connection key, signer's public key and signer relays | To ask the person's signer to sign | Same as above | Same | Same; the person can also revoke Open Media in the signer |
| Secret key (nsec) | Never accessed. It stays in the extension or signer. | — | — | — |
| IDs of notes published (event ID and public key) | Links "View on Nostr" and avoids posting twice | The device's cross-post record | Last 300 posts | Sign-out and account deletion clear it |

## Requirements matrix

Sources are listed with IDs (S1…) under Sources. All were read on 2026-12-08. Nostr has no central terms of service; MUST and SHOULD below are the NIPs' own words.

| ID | Requirement | Source | How Open Media complies | Evidence | Status |
|---|---|---|---|---|---|
| NO-01 | Events follow NIP-01: the ID is the SHA-256 of the serialised event, signed with Schnorr on secp256k1 | S1 | Every note read is checked with `verifyNostrEvent` before it is shown, and every signed note is checked before it is published | `src/connectors/openNetworkFeeds.ts:114-118`; `src/connectors/publishing/nostr.ts:106-118` | Complies |
| NO-02 | Expose private keys to as few systems as possible; sign through a NIP-07 extension or a NIP-46 remote signer | S3; S4 | Open Media never asks for or holds the nsec. On the web it uses `window.nostr`; otherwise it shows a `nostrconnect://` code for a signer app. The signed note must carry the person's public key, or it is refused. | `nostr.ts:12-18`, `:80-104`, `:109-117` | Complies |
| NO-03 | NIP-46: ask only for the permissions needed | S4 | Asks for `sign_event:1`, `sign_event:6`, `sign_event:7` and `get_public_key` only: notes, reposts and reactions. No encryption or other kinds. | `nostr.ts:84` | Complies |
| NO-04 | Act only on the person's request | S1 (good practice; no central rule) | Notes, replies, reactions and reposts are published only from the person's tap, and the signer asks them again if they set it to. Agents can't reach Nostr. | `src/ui/OpenMediaFeed.tsx:263`; `nostr.ts:161-176` | Complies |
| NO-05 | Keep connection secrets safe | S4 | The NIP-46 connection key can only talk to that signer, and the signer can revoke it. Phones: Keychain/Keystore. Web: encrypted with AES-GCM under a non-extractable key kept in IndexedDB, through `networkSecretStorage()`, the same store as the closed networks; a plain copy saved before this change is sealed the first time it is read. It isn't tied to the Open Media account that made it (G-06). | `src/connectors/publishing/nostr.ts:5` (import), `nostr.ts:34-39`, `:153`; `src/auth/networkSecretStorage.ts:53-63`; `src/domain/secretSealing.ts:33-53` (plain copies sealed: `:39-42`); test `src/domain/secretSealing.test.ts`; `src/auth/supabase.ts:90-106` | Complies (fixed 2026-12-08; owner check: G-06) |
| NO-06 | People can disconnect | S4 | Disconnect removes the connection from the device; the hint says to remove Open Media in the signer. Sign-out and account deletion also remove it. | `nostr.ts:133`, `:157-159`; `src/auth/supabase.ts:90-106` | Complies |
| NO-07 | NIP-65: read a person's notes from their write relays; publish to the author's write relays and to tagged people's read relays | S6 | Open Media publishes to and reads from four fixed relays and doesn't read the person's kind 10002 relay list, so notes may not reach the relays their followers use | `src/connectors/nostrRelays.ts:8`, `:43-59`; `nostr.ts:124`; `openNetworkFeeds.ts:131-143` | Partial (G-02) |
| NO-08 | NIP-09: send kind 5 deletion requests to the relays; clients SHOULD hide events with a valid deletion request | S2 | Deleting an Open Media post doesn't send a kind 5 request for the Nostr copy (`removeCopy` exists only for Farcaster). Feed doesn't look up kind 5 events, and relies on relays, which SHOULD stop serving deleted notes. | `src/data/crossPostService.ts:92-111`; `openNetworkFeeds.ts:122-128` | Partial (G-03) |
| NO-09 | NIP-36: respect content warnings | S7 | Notes with a `content-warning` tag, and replies, are left out of Feed | `src/domain/openNetworkPosts.ts:187` | Complies |
| NO-10 | NIP-56: reports are kind 1984 events; clients can use them for moderation | S8 | Notes in Feed can't be reported or their authors blocked in Open Media: the post menu is limited to Open Media posts | `src/ui/OpenMediaFeed.tsx:394` | Partial (G-04) |
| NO-11 | NIP-11: each relay publishes its limits (`max_content_length`, `auth_required`, `payment_required`, `restricted_writes`) and contact | S5 | Open Media doesn't read NIP-11. A note fails only if no relay accepts it, with a plain message. Notes are limited to 16,000 characters, a figure not taken from the relays' documents. The default relays' policies haven't been reviewed. | `nostrRelays.ts:43-59`; `nostr.ts:125`; `src/domain/crossPosting.ts:88`, `:161` | Unclear (G-05) |
| NO-12 | Replies and reactions reference the target with `e` and `p` tags (NIP-10, NIP-25, NIP-18) | S1 | Replies carry a `root` `e` tag and the author's `p` tag; reactions are kind 7 `+`; reposts are kind 6 | `nostr.ts:166-176` | Complies |

## Gaps and remediation

| ID | Gap | Fix | Owner | Due | Done |
|---|---|---|---|---|---|
| G-01 | NIP-46 connection key in plain browser storage on the web (NO-05) | **Code.** Store it through `networkSecretStorage()` with an `owner` check (same change as Bluesky and Mastodon G-01) | Engineering | 2026-12-31 | Fixed 2026-12-08 (encrypted store); the owner check moved to G-06 |
| G-02 | Fixed relays instead of the person's relay list (NO-07) | **Code.** On connect, read the person's kind 10002 list; publish to their write relays plus the defaults; read authors from their write relays | Engineering | 2027-01-31 | |
| G-03 | No NIP-09 deletion request, and Feed doesn't hide deleted notes (NO-08) | **Code.** Implement `removeCopy` for Nostr: sign a kind 5 event with `e` and `k` tags through the signer and send it to the same relays; tell the person deletion isn't guaranteed. In Feed, query kind 5 events for the authors shown and hide notes whose deletion request has the same public key. | Engineering | 2027-01-31 | |
| G-04 | No report or block for Nostr notes (NO-10) | **Code.** Same change as Bluesky G-02; when connected, the person can also publish a NIP-56 kind 1984 report through their signer | Engineering | 2027-01-31 | |
| G-05 | Relay policies and limits not checked (NO-11) | Read each default relay's NIP-11 document and any published policy, drop relays that require payment or auth for reading, and use `max_content_length` for the length check | Owner (review), Engineering (limit) | 2026-12-31 | |
| G-06 | Connection isn't tied to the Open Media account that made it (NO-05) | **Code.** Save the Open Media user ID with the session and drop it on load when another account is signed in, as `oauthNetwork.ts` does (same change as Bluesky G-07 and Mastodon G-06). Sign-out already clears it, so this only matters when a device switches accounts without signing out. | Engineering | 2027-01-31 | |

## Answers to common questions

**Does Open Media hold my Nostr secret key?** No. Notes are signed by your browser extension or your signer app. Open Media only keeps a connection key that lets it ask your signer, which you can revoke there. (NO-02, NO-06)

**What Nostr data does Open Media read?** Public notes and profiles from public relays, read live on your device and checked for valid signatures. Nothing is stored on Open Media's server. (NO-01)

**Does Open Media publish without me?** No. Every note, reply, reaction and repost is your own tap, and your signer can ask you to approve each one. (NO-03, NO-04)

**Can I delete a note I shared to Nostr?** Not from Open Media yet (G-03). You can send a deletion request from another Nostr app; relays should honour it, but Nostr can't guarantee deletion. (NO-08)

## Sources

| ID | Source | Read |
|---|---|---|
| S1 | NIP-01 Basic protocol, https://github.com/nostr-protocol/nips/blob/master/01.md (with NIP-10, NIP-18 and NIP-25 in the same repository) | 2026-12-08 |
| S2 | NIP-09 Event deletion request, https://github.com/nostr-protocol/nips/blob/master/09.md | 2026-12-08 |
| S3 | NIP-07 `window.nostr` capability, https://github.com/nostr-protocol/nips/blob/master/07.md | 2026-12-08 |
| S4 | NIP-46 Nostr remote signing, https://github.com/nostr-protocol/nips/blob/master/46.md | 2026-12-08 |
| S5 | NIP-11 Relay information document, https://github.com/nostr-protocol/nips/blob/master/11.md | 2026-12-08 |
| S6 | NIP-65 Relay list metadata, https://github.com/nostr-protocol/nips/blob/master/65.md | 2026-12-08 |
| S7 | NIP-36 Sensitive content, https://github.com/nostr-protocol/nips/blob/master/36.md | 2026-12-08 |
| S8 | NIP-56 Reporting, https://github.com/nostr-protocol/nips/blob/master/56.md | 2026-12-08 |

## Change log

| Date | Change |
|---|---|
| 2026-12-08 | Report created. Found G-01 to G-05. |
| 2026-12-08 | Connection moved to `networkSecretStorage()`: encrypted on the web, old plain copies sealed on first read (G-01 fixed). The per-account owner check is still missing (new G-06). |
| 2026-12-10 | Agents can reach Nostr through the person's device (ADR 0048): the server now keeps the connected handle and profile link and the actions agents queue, never a key; the person's app signs each action. Rows added to *What Open Media accesses and keeps*. |

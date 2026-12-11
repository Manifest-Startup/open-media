# ADR 0048: Agents can do everything a person can, through their device when keys are needed

- Status: **accepted; built and tested locally, not deployed** (2026-12-10). Supersedes the kept gaps in [ADR 0043](0043-agent-parity-and-every-marketplace.md) §2. Builds on [ADR 0033](0033-every-social-network-bluesky-mastodon-nostr-and-official-oauth.md) and [ADR 0039](0039-farcaster-as-a-full-network.md) (keys stay on the device).

## Context

The owner asked to connect Farcaster, Lens, Bluesky and the other networks through the plugin, and found that they couldn't: the plugin said to use the app. The owner then set a hard rule: **everything a person can do in Open Media, an agent can do through the plugin**, and it applies to every future change.

An audit of `src/domain/agentParity.ts` on 2026-12-10 found 24 capabilities without a tool:

| Kind | Capabilities |
|---|---|
| device-keys | Connecting networks and cross-posting; likes, reshares and replies on other networks; linking a wallet |
| secret | Passwords, passkeys, the authenticator app and recovery codes; saving an AI key; Gmail and Outlook sign-in |
| upload | Profile picture; attaching a video; opening an email attachment |
| apps-only | Apps signed in with Open Media |
| device | Translation settings; GIFs and stickers; contact files; reading import files; dictation |
| internal | Webhooks, caches, realtime tokens and other plumbing |

The reason behind most of them is real: network keys are on the person's device, and Open Media never holds them. A server that can sign for people is a much bigger risk, so the fix must not move keys to the server.

## Decision

### 1. The rule

A capability may have no tool only if it is plumbing (`internal`): nothing a person does. Everything else has a tool, in one of three forms:

- **A direct tool**, when the server can do it as the person (for example `report_comment` or `get_email_attachment`).
- **A relay tool**, when the step needs a key on the person's device. The agent queues the action, and the person's own Open Media app signs and runs it.
- **A hand-off tool**, when only the person's own hand can finish it, such as a password, a passkey, approving a key in a network, or picking a file. The tool returns a link to that exact place in the app; the agent gives it to the person and checks afterwards. This is never a refusal.

`NoToolReason` is now only `'internal'`. `services/mail-sync/src/agentParity.test.ts` fails if any other capability has no tool, so a new screen can't ship without one.

### 2. Networks through the person's device (the relay)

Two owner-only tables (migration `20261210120000_network_relay.sql`, row-level security). Neither holds a key.

- **`network_connections`** records which networks the person connected, as which handle, and whether new posts go there by default. The app writes it:
  - on load, for every network this device has connected;
  - on connect and disconnect;
  - when the default changes.

  It also reads the defaults back, so a change an agent makes appears in the app. A load never deletes a row, because another device may hold that network.
- **`network_actions`** is the queue of what agents asked for: `cross_post`, `interact` (like, reshare, comment), `undo`, `remove_copies` and `disconnect`. While the app is in front it checks every minute (`useNetworkRelay`) and runs the queue with `runNetworkActions` in `src/data/networkRelay.ts`:
  - It skips actions for networks this device hasn't connected, leaving them for the device that has.
  - It claims each action with a conditional update, so two devices never both run it.
  - It re-validates the payload with `parseNetworkAction`.
  - It signs with the existing connector code (`crossPost`, `interactOnNetwork`, `undoOnNetwork`, `removeCrossPostCopies`, `disconnect`) and records the result or the reason it failed.

  Pending actions expire after 7 days. A running action that is never finished (an app closed mid-way) can be taken again after 10 minutes.

Tools:
- `list_connected_networks`, `connect_network` (hand-off), `disconnect_network`, `set_network_posting_default`
- `cross_post`, `interact_on_network`, `undo_on_network`
- `network_actions`, `cancel_network_action`
- `get_network_replies` (public: reads Farcaster replies as the app does)

`delete_post` also queues `remove_copies`, so the person's app deletes the copies where the network allows it.

Queued payloads are checked twice: by the Worker when queued, and by the app before signing. A target must be a well-formed post on the action's own network. A cross-post may name only the person's own post, and it carries that post's stored text, not text the agent supplies.

### 3. Hand-off links

- `open_in_app(setting)` returns `{ url, appUrl, where }` for any id in the settings index:
  - `https://openmedia.site/settings/<id>` opens it in the web app. The Worker now serves the app at every real `/settings/<id>`, and a signed-out visitor signs in first and comes back.
  - `openmedia://settings/<id>` opens it in the phone app.
- `connect_network` adds `?connect=<network>`. The app then opens Settings → Cross-posting and starts connecting at once, so the person only approves in the network.
- The older `/settings/security` address keeps working.

### 4. The other gaps

| Capability | Now |
|---|---|
| Report a comment or a person | `report_comment`, `report_person` (the app's RPCs) |
| GIFs and stickers | `search_gifs`, then the URL as the text of `send_message` (the app sends GIFs the same way) |
| Open an email attachment | `get_email_attachment`: a private signed link valid for 10 minutes. `list_email` now lists each attachment's id, name, type and size. |
| Contact files | `list_my_contacts` and `save_contacts` (the cards themselves) |
| Passwords, passkeys, authenticator, recovery codes; AI key; Gmail or Outlook sign-in; wallet; profile picture; video file; apps signed in with Open Media; translation settings | `open_in_app` |
| Reading picked files; dictation | `internal`: input methods on the device. Agents pass contents and text directly. |

### 5. Data

- The connected handle, profile link and queued actions are personal data. They are in both data exports (the app's and `export_my_data`) and are deleted with the account.
- The compliance reports for Bluesky, Mastodon, Nostr, X, Threads, LinkedIn, Instagram and Facebook list them.

## Architecture: one capability, one implementation, many front doors

Parity holds only if adding a capability is cheap and the app and agents can't drift apart. Every feature follows the same shape:

| Layer | Owns | Rule |
|---|---|---|
| `src/domain` | Pure rules shared by app, Worker and tests: what is valid, where a setting lives, what a payload may hold (`networkRelay.ts`, `settingsIndex.ts`, `agentParity.ts`) | No I/O. Imported by both sides, never duplicated. |
| `src/connectors` | One adapter per network behind one interface (`PublishingConnector`, interactions) | New network = new adapter; callers never change (open/closed, Liskov). |
| `src/data` | The app's use cases (`crossPostService`, `interactionService`, `networkRelay`) | The relay runs the **same** use cases as the app's buttons; it never re-implements signing. |
| `src/ui` | Screens and hooks | No business rules; calls `src/data`. |
| Worker `agentApi.ts` | The agent's front door: one `Account` method per capability, then a thin tool registration | Tools hold no rules: they validate input with `src/domain` and call the method. REST, MCP and WebMCP share the method. |
| Database | Authorization (row-level security) and invariants (checks, unique keys) | Never trust the caller: app, agent or another device. |

Principles applied:

- **Single source of truth.** Several things are data, and everything else is generated from them:
  - capabilities: `agentParity.ts`;
  - settings and their places: the settings index;
  - skills and commands: `agentSkills.ts`;
  - plugin version: `release.json`.

  This covers plugin files, READMEs, hand-off links and parity tests.
- **Single responsibility and open/closed.** The relay runner claims, validates and records. Each action kind is one entry in a typed handler map (`handlers` in `src/data/networkRelay.ts`). A new kind adds one entry and one domain parser case, and the compiler forces the handler to exist.
- **Dependency inversion.** The relay and tools depend on the connector interface and on domain validators, not on a network's SDK. SDKs load lazily inside adapters.
- **DRY across the trust boundary.** The same `parseNetworkAction` / `parseInteractionTarget` runs in the Worker when queued and on the device before signing. `handOffLink` builds every link for both tools and the app's router (`readHandOff`).
- **Idempotent, at-most-once side effects.**
  - Agent keys never repeat.
  - Automatic keys only dedupe while an action waits.
  - A claim is a compare-and-set on `(status, updated_at)`, and only the holder of the claim records the outcome.
  - A publishing action that stopped part-way through is failed, not re-sent.
- **Guards over guidelines.**
  - `agentParity.test.ts`: no capability without a tool.
  - The skills drift test.
  - The release hash test: no plugin change without a new version.
  - pgTAP: owner-only data.

Manifest follows the same shape (ADR 0004/0027). Tools are generated from its GraphQL schema, so a resolver is the single implementation. Person-only steps return `connectUrl` / `action_required`, and `check.py` area `plugin` is the guard.

## Consequences

- An agent's network action runs only when Open Media is open on a device that holds that network's key. Tools say so, and `network_actions` shows what is waiting. Actions that are never picked up expire after a week.
- A network connected on a device that hasn't opened Open Media since this release isn't listed until it opens once.
- A person's account grant can now queue network actions. The person approves each public action with their agent as before, and every action is visible in `network_actions`. A disconnect (from the app or by an agent) stops it.
- Not yet: setting a profile picture or attaching a video from a URL without the person's hand. Both are hand-offs today. A server-side fetch of a public image or video is a possible later step.

## Verification

- `src/domain/networkRelay.test.ts`: payload checks, expiry and hand-off links.
- `services/mail-sync/src/networkRelayTools.test.ts`: the tools' calls and answers.
- `webApp.test.ts`: settings addresses are served as the app.
- `agentParity.test.ts`: the hard rule.
- The database migration and the app's relay on a real device need `npm run test:db` and an EAS build. They are not verified in this change.

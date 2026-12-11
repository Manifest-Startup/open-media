# Convo repository guidance

- Read the exact Expo SDK 56 documentation at <https://docs.expo.dev/versions/v56.0.0/> before changing Expo or React Native code.
- Preserve the boundary between `src/domain`, `src/connectors`, `src/data`, and `src/ui`.
- Never add real credentials, tokens, mailbox exports, or personal message data to the repository.
- Keep connector support claims aligned with working code. Mock or proposed connectors must be labeled clearly.
- Every connection to another network or service has a compliance report in `docs/compliance/` (format: `docs/compliance/TEMPLATE.md`, index: `docs/compliance/README.md`). Write it before turning a connection on, and update its matrix, *Last reviewed* and change log whenever the connection's code, scopes, stored data or the network's terms change.
- Keep generated output inside this repository or an operating-system temporary directory.
- Licences (ADR 0046, map in `NOTICE`): core is AGPL-3.0-only; `agent-plugin/`, `skills/`, `packages/*` and the root agent manifests are Apache-2.0; prose in `docs/` is CC-BY-4.0. New manifests and packages declare the licence of their directory, and screens that show credits keep the `attribution` line from `src/domain/about.ts`. Commits are signed off (`git commit -s`).

## Finding code (knowledge graph)

- Before grepping or reading whole files, query the graph: `python3 scripts/knowledge-graph/kg.py overview | search <words> | sym <name> | file <path> | impact <name|path> | path <a> <b> | table <name> | route <prefix> | adr <n>`. Then read only the lines you need (`kg.py body <name>`).
- It rebuilds itself when `.ts`/`.tsx`/`.sql`/`.md` files change. Details and limits: `scripts/knowledge-graph/README.md`.

## Cross-platform verification (required for every change)

Open Media ships as one app on web, iOS, and Android. A change is not done until it is tested on every platform it can affect, not just the one it was written on.

- **Web**: run the app (`npm run local`, or the `web` preview) and exercise the change in a browser at desktop width and at phone width (375 px), signed out and signed in. Check the console for errors.
- **iOS and Android: Expo cloud (EAS) only.** Never run a local simulator or emulator on this Mac (it can't handle the compute; a hook blocks it). Build with `mobile build all --environment preview` (`preview-device` for an iOS build that installs on a phone), run Maestro flows with `mobile test e2e`, and drive a cloud device with `mobile simulator start` + `mobile device ... --remote`. Check layout at phone size, the keyboard, safe areas, and native modules such as video. A TestFlight build comes from `npx eas-cli build -p ios --profile production --auto-submit`, which the owner runs.
- **Shared logic**: add or update unit tests (`npm run check` covers the typecheck, app and Worker tests, and the web export), and run `npm run test:db` for database changes.
- **Report honestly**: say which platforms were verified and how, and name anything not verified (for example, a feature that needs a real network account, a physical device, or production-only services) instead of implying it works.

## Web performance

- Icons come from `src/ui/Icon.tsx` (Ionicons cut down to the icons used). Never import `@expo/vector-icons` or its barrel directly: the barrel alone adds about 450 KB. After using a new icon, run `npm run icons:subset`; the typecheck fails until you do.
- Screens and heavy features that aren't on the first page load with `lazyComponent` (`src/ui/lazyComponent.tsx`) or `import()`, so the web build splits them into their own files. Keep large data (catalogs, SDKs, signing code) out of modules the first page imports.
- Content-hashed build files are served with a one-year immutable cache (`services/mail-sync/src/webApp.ts`), and `npm run build:web` adds font preloads and preconnects to the page.

## Memory and scrolling (ADR 0038)

- Long lists are `FlatList`, never `ScrollView` + `.map`; rows are `React.memo` with stable callbacks.
- Inline video goes through `usePlayback` (`src/ui/usePlayback.ts`): one plays, at most two players exist, and lists report `onViewableItemsChanged` via `reportVisibleMedia`.
- Styles: `useThemedStyles(createStyles)`, never `useMemo(() => createStyles(colors))` per instance.
- Polls set state only when data changed and stop in the background. Module-level caches must be bounded. Context provider values must be memoized.
- Leak check: `globalThis.__openMedia.resources()` in development (web console or Playwright); register new expensive resources with `trackResource`. `src/domain/performanceRules.test.ts` enforces these rules. Open issues and the plan: `docs/PERFORMANCE_SECURITY_REVIEW.md`.

## Agent plugin and agent site

- Skills live in `src/domain/agentSkills.ts`; run `npm run agent-plugin:sync` after changing them (a test fails if `agent-plugin/skills` drifts). Never edit the generated `SKILL.md` files.
- Slash commands are data too (`agentCommands` in the same file); the sync also writes `agent-plugin/commands/` and the tool/skill/command counts in both READMEs.
- One plugin, many marketplaces (ADR 0027, 0043): `agent-plugin/` holds the Claude (`.claude-plugin/`), Codex (`.codex-plugin/`), Agent Plugins standard (`plugin.json` + `mcp.json`, also read by Kiro, Copilot and ChatGPT), Cursor (`.cursor-plugin/`), Antigravity (`.antigravity-plugin/` + `mcp_config.json`), MCP Registry (`registry/`) and Docker draft (`registry/docker/`) files; Gemini CLI's `gemini-extension.json` and `glama.json` are at the repo root.
- **Hard rule: everything a person can do in Open Media, an agent can do through the plugin (ADR 0048).** Every change that adds or changes something a person can do ships its MCP tool in the same change. Only plumbing (`internal`) may have no tool. Steps only the person's hand can finish (passwords, passkeys, approving a key, picking a file) are hand-off tools that return a link to that exact place (`open_in_app`, `connect_network`), never a refusal. Actions signed with keys on the device are queued for the person's app (`network_actions`, `src/data/networkRelay.ts`). Teach the tool in a skill, run `npm run agent-plugin:sync`, and bump the plugin version. Follow the architecture in ADR 0048: rules in `src/domain` shared by app and Worker, one use case in `src/data` reused by the app and the relay (never a second implementation), thin tools over one `Account` method, new network = new connector, new relay action = one entry in the typed `handlers` map.
- Parity (ADR 0043, 0048): every REST operation and `src/data` function must map to an MCP tool in `src/domain/agentParity.ts`; `agentParity.test.ts` enforces it. Keep name, version and the three servers equal everywhere (a test checks). Any change under `agent-plugin/` needs a new version (installed copies are cached by version): `npm run agent-plugin:bump -- X.Y.Z`, recorded in `agent-plugin/release.json`; a test fails until you do. The account server is `/account/mcp` with OAuth, so no manifest ever holds a token, header or env placeholder.
- WebMCP tools are data in `src/domain/webMcpTools.ts`, used by both the Worker's pages and the web app. Keep them read-only.

## ONDC seller app

- ADR 0015. Protocol code is in `services/mail-sync/src/ondc/`, store rules are in `src/domain/ondc.ts`, and the database is `supabase/migrations/20261028120000_ondc_stores.sql`.
- ONDC keys exist only as Worker secrets (`npm run ondc:keys` prints them; never commit or paste them). Keep `crypto.test.ts` passing against ONDC's published signing example.
- Never accept an ONDC order action until phase 2 is built. Unsupported actions must NACK with 40001. Callbacks go only to the buyer app's registered host.

<!-- mobile-infra:begin (generated by `mobile init`; edit policies/ and mobile.config.json, not this block) -->
## Mobile build, test and release (mobile-infra 0.1.0)

One interface for every agent and person: `node tools/mobile/mobile.mjs <command> [--json] [--dry-run]` (CLI; `npm run mobile -- <command>` in the app folder) or the `mobile` MCP server (`node tools/mobile/mobile.mjs mcp`). Both run the same policy-checked operations.

- Start with `mobile capabilities --json` (what is configured), `mobile doctor --json` (what is broken) and `mobile status` (recorded runs you can resume by action id). `.agents/capabilities.json` is the committed snapshot.
- Builds, devices and tests run in the cloud: `mobile build <ios|android|all> --environment preview`, `mobile simulator start --platform ios`, `mobile device <launch|inspect|tap|type|screenshot> --remote`, `mobile test e2e` (Maestro on EAS). Local, free gates (no simulators): `mobile test all`. Never run local simulators, emulators or Maestro.
- Releases: `mobile release plan` → `release prepare` → `release verify` → `release request`. The release workflow stops at Expo `require-approval` jobs that **only a person** approves. Agents never approve, submit for App Review, promote a Play track to production, or publish a production OTA.
- Policies are in `policies/` (permissions, budget, release). Editing them cannot loosen an operation below its built-in default; changes need code-owner review.
- Never print, commit or ask for secrets. Signing credentials stay in EAS / Xcode Cloud, never in the repo. Store compliance answers (privacy, encryption, age rating) come from a person, never from a guess.
- Report test results honestly: deterministic checks gate releases; agentic QA adds evidence (`mobile test agentic --record report.json`) and cannot report an unexecuted step as passed.
- Details, runbooks and recovery: `docs/mobile/README.md`.
<!-- mobile-infra:end -->

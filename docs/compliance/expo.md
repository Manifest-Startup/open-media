# Expo (EAS) compliance report

| | |
|---|---|
| **Connection** | Expo Application Services (EAS): cloud builds, workflows (preview, Maestro E2E, agentic QA, release candidate), environment variables, Expo cloud simulators, EAS Submit; Expo's remote MCP server for coding agents |
| **How it connects** | EAS CLI and the EAS GitHub/workflow runners, signed in to the owner's Expo account; Expo MCP (`https://mcp.expo.dev/mcp`, Streamable HTTP, OAuth through a browser sign-in) declared in `.codex/config.toml`, `.cursor/mcp.json`, `.gemini/settings.json` and `opencode.json` |
| **Developer app** | Expo project `convo` (id 2f0016fb…) on the owner's Expo account `mihirkavishwar`, managed at expo.dev |
| **Secrets** | None in the repository. Build-time values are EAS environment variables (`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `EXPO_PUBLIC_OPEN_MEDIA_API_URL`, `EXPO_PUBLIC_CONVO_API_URL`), all public by design. Signing credentials and the App Store Connect key live in EAS credentials. CI uses `EXPO_TOKEN` from an Expo robot user when set. |
| **Status** | Live since 2026-11-29 (builds and workflows; agentic QA runs only when an agent credential is configured) |
| **Last reviewed** | 2026-11-29 by Claude Code for the owner |
| **Next review** | 2027-05-29, or sooner when Expo changes its terms, privacy policy or MCP tools |
| **Related ADRs** | 0042 (sign-in emails with a code); mobile-infra in `docs/mobile/README.md` |

## Summary

Open Media uses Expo only to build, test and ship its own app, which is the use Expo's terms allow. No personal or account data of Open Media users is sent to Expo: builds contain source code and public configuration only, and tests use synthetic data. Open items: Expo's own retention periods for build artifacts and logs aren't published (EXP-08, Unclear), and the subprocessor list hasn't been reviewed (EXP-09).

## What Open Media accesses and keeps

| Data | Why | Where it lives | How long | How it is deleted |
|---|---|---|---|---|
| App source code at a commit | Cloud builds and workflow jobs | Expo build servers | Not published by Expo (EXP-08) | Delete builds in the Expo dashboard, or the project |
| Public build config (`EXPO_PUBLIC_*`) | Compiled into the app; already public in the web app | EAS environment variables, plain text | Until changed | `eas env:delete` |
| Build artifacts and logs | Install test builds, diagnose failures | Expo | Not published (EXP-08) | Expo dashboard |
| Signing certificates, push key, App Store Connect API key | Signed builds and TestFlight uploads | EAS credentials | Until revoked | `eas credentials`, Apple Developer portal |
| Cloud simulator sessions | Hands-on QA of preview builds | Expo Simulators | Session length (time-boxed by `mobile simulator start`, 30 min max) | Ends with `mobile simulator stop` |

## Requirements matrix

| ID | Requirement | Source (retrieved date) | How Open Media complies | Evidence | Status |
|---|---|---|---|---|---|
| EXP-01 | Use the services only to build and deploy your own apps | Terms of service (2026-11-29) | Builds only Open Media's own app | `eas.json`, `.eas/workflows/` | Complies |
| EXP-02 | Keep the account secure; one person per login; no accounts registered by bots or agents | Terms 2.3 (2026-11-29) | The account was registered and is owned by the owner; agents act through the owner's signed-in CLI or a robot user token, and never create accounts | `docs/mobile/README.md` (sign-in is a person's step) | Complies |
| EXP-03 | No crypto-mining, scraping, spyware, malware or unlawful use; follow the Acceptable Use Policy | Terms 2.4, 2.7 (2026-11-29) | The app is a social client; builds and jobs run only its tests | `.eas/workflows/*.yml` | Complies |
| EXP-04 | You are responsible for the content you upload, including code | Terms 3.1 (2026-11-29) | Uploads are this repository at a reviewed commit; no user data or credentials are in the repo | `AGENTS.md` (never commit secrets), GitHub secret scanning | Complies |
| EXP-05 | Values compiled into client code are public; "secret" visibility doesn't protect them | Environment variables docs (2026-11-29) | Only public values are `EXPO_PUBLIC_*`; server secrets stay in Worker secrets and Infisical, never in EAS client env | `src/auth/supabase.ts` (publishable key only) | Complies |
| EXP-06 | Choose plain text, sensitive or secret visibility per variable | Environment variables docs (2026-11-29) | The four public values are plain text; any job-only credential (for example an agent key for agentic QA) must be added as secret | `.eas/workflows/agentic-ci.yml` | Complies |
| EXP-07 | Expo MCP signs in with the account and can trigger builds, submissions and public review replies | Expo MCP docs (2026-11-29) | Agents use the `mobile` tool's policy checks first; production builds are refused outside the release workflow; App Store and Play submission and public replies need the owner's approval | `tools/mobile/mobile.mjs` (build op), `policies/` | Complies |
| EXP-08 | Retention periods for builds, logs and env vars | Privacy policy (2026-11-29) | Expo states only "as long as reasonably necessary" | — | Unclear |
| EXP-09 | Subprocessors and international transfers (EU-U.S. DPF, SCCs) | Privacy policy (2026-11-29) | No Open Media user data is sent to Expo, so transfers concern only the owner's account and source code | — | Partial (list not reviewed) |
| EXP-10 | Beta features are as-is, not for production | Terms 2.5 (2026-11-29) | Expo Simulators (experimental) are used only for QA, never in the release path | `docs/mobile/README.md` | Complies |
| EXP-11 | MCP results reach the agent's model provider, which keeps its own retention | Expo MCP docs (2026-11-29) | Agents read build and workflow logs only; logs contain no user data, and tests use synthetic accounts | `docs/mobile/README.md` (synthetic data only) | Complies |

## Gaps and remediation

| ID | Gap | Fix | Owner | Due | Done |
|---|---|---|---|---|---|
| EXP-08 | Expo publishes no retention periods for build artifacts and logs | Ask Expo support, or delete old builds periodically | Owner | 2027-02-28 | |
| EXP-09 | Expo's subprocessor list isn't reviewed | Read expo.dev/privacy/subprocessors and record it here | Owner | 2027-02-28 | |

## Answers to common questions

- **What data goes to Expo?** Source code and public build configuration, to build and test the app. No Open Media user data (EXP-04, EXP-05).
- **Are secrets stored at Expo?** Signing credentials and the App Store Connect key, in EAS credentials. Values compiled into the app are public by design (EXP-05, EXP-06).
- **Can an agent ship to the App Store by itself?** No. Production builds run only through the release workflow, which stops for a person's approval, and submission needs the owner's approval (EXP-07).

## Sources

- Expo terms of service, https://expo.dev/terms (effective 2026-11-02), read 2026-11-29.
- Expo privacy policy, https://expo.dev/privacy (updated 2026-11-10), read 2026-11-29.
- Environment variables in Expo Services, https://docs.expo.dev/eas/environment-variables/, read 2026-11-29.
- Using Model Context Protocol (MCP) with Expo, https://docs.expo.dev/eas/ai/mcp/, read 2026-11-29.

## Change log

| Date | Change |
|---|---|
| 2026-11-29 | First report: EAS builds, workflows, environment variables, cloud simulators and Expo MCP. |

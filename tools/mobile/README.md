# tools/mobile

Vendored copy of **mobile-infra 0.1.0**: one dependency-free file (`mobile.mjs`) that gives people, CI and every coding agent the same build, test and release operations for this app, as a CLI (`npm run mobile -- <command>`) and as an MCP server (`node tools/mobile/mobile.mjs mcp`).

- `schemas/`: JSON Schemas for `mobile.config.json`, `policies/*.json`, `.agents/capabilities.json` and QA evidence reports.
- `VERSION`: the vendored version. `mobile doctor` reports drift; upgrade with `mobile init --upgrade` from a newer mobile-infra.

Do not edit `mobile.mjs` by hand: it is a build output. Licence: Apache-2.0.

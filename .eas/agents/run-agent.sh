#!/usr/bin/env bash
# mobile-infra: provider-agnostic headless agent runner for EAS custom jobs.
# Usage: run-agent.sh <prompt-file> <device|change>
# Runners (pinned): Claude Code, Codex. Cursor/Gemini/OpenCode work as local clients
# through the same CLI and MCP; add a branch here once their headless CLI is pinned.
# Picks the first agent whose credential is present. No credential => exits 3
# (blocked), so conventional CI keeps working without any AI provider.
set -euo pipefail
prompt_file="$1"; mode="${2:-device}"
mkdir -p agent-output
[ -f "$prompt_file" ] || { echo "prompt not found: $prompt_file" >&2; exit 2; }
prompt="$(cat "$prompt_file")
Mode: ${mode}. Build: ${MOBILE_BUILD_ID:-unknown}. Commit: ${EAS_BUILD_GIT_COMMIT_HASH:-$(git rev-parse HEAD 2>/dev/null || echo unknown)}.
Write the evidence report to agent-output/report.json (schema: tools/mobile/schemas/evidence.schema.json)."

run() { echo "agent runner: $1" >&2; shift; "$@" ; }
if [ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}${ANTHROPIC_API_KEY:-}" ]; then
  run claude npx --yes @anthropic-ai/claude-code@2.1.332 -p "$prompt" --output-format json --max-turns 60 \
    --allowedTools "Bash(node tools/mobile/mobile.mjs *),Bash(npx eas-cli simulator:*),Read,Write(agent-output/**)" > agent-output/transcript.json
elif [ -n "${CODEX_API_KEY:-}" ]; then
  run codex npx --yes @openai/codex@0.172.0 exec --sandbox workspace-write --json "$prompt" > agent-output/transcript.jsonl
else
  echo "No agent credential in this environment; skipping agentic QA (deterministic checks still gate releases)." >&2
  exit 3
fi
if [ ! -f agent-output/report.json ]; then
  echo "The agent finished without writing agent-output/report.json, so there is no evidence: failing." >&2
  exit 1
fi
node tools/mobile/mobile.mjs test agentic --record agent-output/report.json --json

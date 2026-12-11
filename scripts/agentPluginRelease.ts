/**
 * The agent plugin's release record (agent-plugin/release.json): its version and a hash of its files.
 * Installed copies of the plugin are cached by version, so a change under agent-plugin/ that keeps the
 * old version never reaches anyone. agentSkills.test.ts fails when the files change without a bump;
 * `npm run agent-plugin:bump -- X.Y.Z` writes the new version everywhere and records it here.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
export const pluginRoot = join(repoRoot, 'agent-plugin');
export const releaseFile = join(pluginRoot, 'release.json');

/** Every file that states the plugin's version (agentSkills.test.ts checks they agree). */
export const versionFiles = [
  'agent-plugin/plugin.json',
  'agent-plugin/.claude-plugin/plugin.json',
  'agent-plugin/.codex-plugin/plugin.json',
  'agent-plugin/.antigravity-plugin/plugin.json',
  'agent-plugin/.cursor-plugin/plugin.json',
  'agent-plugin/registry/open-media.server.json',
  'agent-plugin/registry/open-media-account.server.json',
  'agent-plugin/registry/open-media-docs.server.json',
  'gemini-extension.json',
].map((path) => join(repoRoot, path));

export const versionField = /("version"\s*:\s*)"[^"]*"/;
const skipped = new Set(['node_modules', '__pycache__', '.DS_Store', '.in_use']);

function files(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (skipped.has(entry.name)) return [];
    const path = join(folder, entry.name);
    return entry.isDirectory() ? files(path) : entry.isFile() ? [path] : [];
  });
}

/** Hash of every plugin file, with version fields blanked so a bump alone doesn't count. */
export function pluginHash(): string {
  const digest = createHash('sha256');
  const paths = files(pluginRoot).filter((path) => path !== releaseFile).map((path) => relative(pluginRoot, path).split(sep).join('/')).sort();
  for (const path of paths) {
    let data = readFileSync(join(pluginRoot, path));
    if (path.endsWith('.json')) data = Buffer.from(data.toString('utf8').replace(new RegExp(versionField.source, 'g'), '$1""'));
    digest.update(path).update('\0').update(data).update('\0');
  }
  return digest.digest('hex');
}

export function pluginVersion(): string {
  return (JSON.parse(readFileSync(join(pluginRoot, 'plugin.json'), 'utf8')) as { version: string }).version;
}

export function readRelease(): { version: string; contentHash: string } {
  return JSON.parse(readFileSync(releaseFile, 'utf8')) as { version: string; contentHash: string };
}

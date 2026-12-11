/** `npm run agent-plugin:bump -- X.Y.Z`: set a new plugin version everywhere and record it (see agentPluginRelease.ts). */
import { readFileSync, writeFileSync } from 'node:fs';
import { relative } from 'node:path';

import { pluginHash, pluginVersion, releaseFile, repoRoot, versionField, versionFiles } from './agentPluginRelease';

const version = process.argv[2] ?? '';
const parts = (value: string) => value.split('.').map(Number);
const newer = (a: number[], b: number[]) => a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2];

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`usage: npm run agent-plugin:bump -- X.Y.Z (got "${version}")`);
  process.exit(1);
}
if (!newer(parts(version), parts(pluginVersion()))) {
  console.error(`${version} must be newer than ${pluginVersion()}`);
  process.exit(1);
}
for (const file of versionFiles) {
  const text = readFileSync(file, 'utf8');
  if (!versionField.test(text)) {
    console.error(`no version field in ${relative(repoRoot, file)}`);
    process.exit(1);
  }
  writeFileSync(file, text.replace(versionField, `$1"${version}"`));
}
writeFileSync(releaseFile, `${JSON.stringify({ version, contentHash: pluginHash() }, null, 2)}\n`);
console.log(`agent plugin is now ${version}`);

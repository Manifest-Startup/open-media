import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Production sign-in emails come from Open Media's own sender and carry a one-time code (ADR 0042).
// The web build turns the code box on in scripts/build-web-production.ts; every EAS (iOS/Android)
// build must do the same, or phones hide the code box and sign-in depends on the email link
// finding its way back into the app.
type Profile = { extends?: string; env?: Record<string, string> };
const eas = JSON.parse(readFileSync(new URL('../../eas.json', import.meta.url), 'utf8')) as { build: Record<string, Profile> };

function resolvedEnv(name: string, seen = new Set<string>()): Record<string, string> {
  const profile = eas.build[name];
  assert.ok(profile, `eas.json has no build profile "${name}"`);
  assert.ok(!seen.has(name), `eas.json profile "${name}" extends itself`);
  seen.add(name);
  return { ...(profile.extends ? resolvedEnv(profile.extends, seen) : {}), ...profile.env };
}

test('every EAS build profile shows the sign-in code box, like the production web build', () => {
  for (const name of Object.keys(eas.build)) {
    assert.equal(resolvedEnv(name).EXPO_PUBLIC_SIGN_IN_EMAIL_CODES, '1', `eas.json build.${name} must set EXPO_PUBLIC_SIGN_IN_EMAIL_CODES=1`);
  }
});

/**
 * The terms a person agrees to when creating an account (App Store Review Guideline 1.2): the
 * terms of use, which hold the community rules. The version is the date the terms last changed;
 * it is stored with the account so Open Media knows which terms each person agreed to.
 */

export const termsUrl = 'https://openmedia.site/terms';
export const communityRulesUrl = 'https://openmedia.site/terms#community-rules';
export const privacyUrl = 'https://openmedia.site/privacy';
export const termsVersion = '2026-12-09';

/** The line every new account agrees to, word for word. */
export const zeroToleranceLine = 'No tolerance for objectionable content or abusive users.';

/** Stored in the new account's metadata when it is created. */
export function termsAcceptance(now: Date = new Date()): { terms_version: string; terms_accepted_at: string } {
  return { terms_version: termsVersion, terms_accepted_at: now.toISOString() };
}

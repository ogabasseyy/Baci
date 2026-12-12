import { expect, it } from 'vitest';
import { archiveActivationPrivacySealSchema } from './archive-activation-privacy-seal';

it.each([
  { sealed: true, revision: 0 },
  { sealed: false, revision: 2_147_483_647 },
])('accepts a boolean seal and a nonnegative integer revision %j', (reply) => {
  expect(archiveActivationPrivacySealSchema.safeParse(reply).success).toBe(
    true
  );
});

it.each([
  { sealed: false, revision: -1 },
  { sealed: false, revision: '3' },
  { sealed: false, revision: 2_147_483_648 },
  { sealed: 'true', revision: 2 },
])('rejects a malformed seal %j', (reply) => {
  expect(archiveActivationPrivacySealSchema.safeParse(reply).success).toBe(
    false
  );
});

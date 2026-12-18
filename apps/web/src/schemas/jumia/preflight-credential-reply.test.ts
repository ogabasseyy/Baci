import { expect, it } from 'vitest';
import { jumiaPreflightCredentialReplySchema } from './preflight-credential-reply';

const reply = {
  credentialCiphertext: 'Ab_-'.repeat(8192),
  merchantId: 'a0000000-0000-4000-8000-000000000001',
  clientKeyHash: 'a'.repeat(64),
  tokenExpiresAt: '2030-01-01T00:15:00.123456+00:00',
  scopeExpiresAt: '2030-01-01T00:00:15.123457+00:00',
};

it('accepts the exact frozen encrypted projection at the stored ciphertext limit', () => {
  const parsed = jumiaPreflightCredentialReplySchema.parse(reply);
  expect(parsed).toEqual(reply);
  expect(Object.isFrozen(parsed)).toBe(true);
});

it.each([
  { credentialCiphertext: 'A'.repeat(32_769) },
  { credentialCiphertext: 'A'.repeat(31) },
  { credentialCiphertext: 'A'.repeat(33) },
  { credentialCiphertext: `${'A'.repeat(32)}\n` },
  { credentialCiphertext: `${'x'.repeat(32)}=` },
  { merchantId: 'A0000000-0000-4000-8000-000000000001' },
  { clientKeyHash: 'A'.repeat(64) },
  { tokenExpiresAt: '2030-02-30T00:15:00.123456+00:00' },
  { tokenExpiresAt: '2030-01-01T00:15:00.1234567+00:00' },
  { scopeExpiresAt: undefined },
  { scopeExpiresAt: '2030-01-01T00:00:15.123457Z' },
  { refreshToken: 'synthetic' },
])('rejects a malformed wire projection %#', (changes) => {
  expect(
    jumiaPreflightCredentialReplySchema.safeParse({ ...reply, ...changes })
      .success
  ).toBe(false);
});

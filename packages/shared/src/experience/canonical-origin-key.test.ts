import { expect, it } from 'vitest';
import { isCanonicalPilotOriginKey } from './canonical-origin-key.mjs';

const encode = (fill: number) =>
  btoa(String.fromCharCode(...new Uint8Array(32).fill(fill)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

it('accepts canonical 32-byte base64url origin keys', () => {
  for (const key of [encode(0), encode(255)]) {
    expect(isCanonicalPilotOriginKey(key)).toBe(true);
  }
});

it('rejects noncanonical pad bits and malformed origin keys', () => {
  const canonical = encode(0);
  expect(isCanonicalPilotOriginKey(`${canonical.slice(0, -1)}B`)).toBe(false);
  for (const key of [undefined, '', 'A'.repeat(42), `${canonical}=`, '*']) {
    expect(isCanonicalPilotOriginKey(key)).toBe(false);
  }
});

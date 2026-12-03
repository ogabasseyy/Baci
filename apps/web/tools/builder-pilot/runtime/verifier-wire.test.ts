// @vitest-environment node
import { expect, it } from 'vitest';
import { isPrivatePort, verifierSignature } from './verifier-wire';

it('signs the exact payload with a separate audience for build and capture', () => {
  const key = Buffer.alloc(32, 7);
  expect(verifierSignature(key, 'build', '{}')).toBe(
    '5d51d9fe625d630526de1c61857e531afe279b0a7a841a14660a6515bc3fee4c'
  );
  expect(verifierSignature(key, 'capture', '{}')).toBe(
    'b88412ecc6f17fc3cc1bc5c9de254a0b477db441d10f987feab9ca746ac3fac8'
  );
  expect(verifierSignature(key, 'build', '{ }')).not.toBe(
    verifierSignature(key, 'build', '{}')
  );
});

it('accepts only nonzero integer TCP ports', () => {
  expect([1, 18796, 65535].every(isPrivatePort)).toBe(true);
  expect(
    [-1, 0, 1.5, 65536, Number.NaN, Number.POSITIVE_INFINITY].some(
      isPrivatePort
    )
  ).toBe(false);
});

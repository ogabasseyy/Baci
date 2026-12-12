import { describe, expect, it } from 'vitest';
import { builderPilotSchema } from './builder-pilot-schema';

const actorUserId = '4b980177-1761-44d3-98eb-1d5b8058355a';
const merchantId = '2bbd3026-e4a0-471e-ae1e-8d731f87dbaf';
const canonicalKey = Buffer.alloc(32).toString('base64url');
const nonCanonicalKey = `${canonicalKey.slice(0, -1)}B`;
const signingKey = {
  kty: 'EC',
  crv: 'P-256',
  alg: 'ES256',
  kid: 'pilot-synthetic',
  x: canonicalKey,
  y: canonicalKey,
  d: canonicalKey,
};
const fixture = {
  databaseUrl: 'postgresql://pilot.example.test/builder',
  pilot: { actorUserId, merchantId },
  clientId: 'baci-chatgpt-builder-v1',
  callback: 'https://chat.example.test/oauth/callback',
  cookieKeys: ['synthetic-cookie-key'.repeat(2)],
  signingKeys: [signingKey],
  vault: { activeKeyId: 'pilot-v1', keys: { 'pilot-v1': canonicalKey } },
  upstream: {
    issuer: 'https://auth.example.test',
    clientId: 'synthetic_oidc',
    clientSecret: 'synthetic-client-secret',
  },
  supabase: { url: 'https://db.example.test', anonKey: 'synthetic-anon' },
  connectionTtlSeconds: 3600,
};

describe('builderPilotSchema', () => {
  it('accepts a complete synthetic issuer configuration', () => {
    expect(builderPilotSchema.parse(fixture)).toEqual(fixture);
  });

  it.each([
    { connectionTtlSeconds: 3600 },
    { connectionTtlSeconds: 2592000 },
    { cookieKeys: Array(3).fill(fixture.cookieKeys[0]) },
    { signingKeys: Array(3).fill(signingKey) },
  ])('accepts boundary configuration %j', (update) => {
    expect(
      builderPilotSchema.safeParse({ ...fixture, ...update }).success
    ).toBe(true);
  });

  it.each([
    ['a different client ID', { clientId: 'other-client' }],
    [
      'an invalid actor UUID',
      { pilot: { actorUserId: 'invalid', merchantId } },
    ],
    ['a relative callback', { callback: '/oauth/callback' }],
    ['a TTL below the minimum', { connectionTtlSeconds: 3599 }],
    [
      'a TTL equal to the database qualification deadline',
      { connectionTtlSeconds: 3300 },
    ],
    ['the former five-minute minimum', { connectionTtlSeconds: 300 }],
    ['a TTL above the maximum', { connectionTtlSeconds: 2592001 }],
    ['a fractional TTL', { connectionTtlSeconds: 300.5 }],
    ['an empty cookie key ring', { cookieKeys: [] }],
    [
      'too many cookie keys',
      { cookieKeys: Array(4).fill(fixture.cookieKeys[0]) },
    ],
    ['a short cookie key', { cookieKeys: ['x'.repeat(31)] }],
    ['an empty signer ring', { signingKeys: [] }],
    ['too many signers', { signingKeys: Array(4).fill(signingKey) }],
    [
      'an unsupported signer algorithm',
      { signingKeys: [{ ...signingKey, alg: 'ES384' }] },
    ],
    [
      'a noncanonical signer coordinate',
      { signingKeys: [{ ...signingKey, x: nonCanonicalKey }] },
    ],
    [
      'a noncanonical vault key',
      { vault: { ...fixture.vault, keys: { 'pilot-v1': nonCanonicalKey } } },
    ],
    [
      'an invalid vault key ID',
      { vault: { ...fixture.vault, activeKeyId: 'pilot/v1' } },
    ],
    [
      'a short upstream secret',
      { upstream: { ...fixture.upstream, clientSecret: 'short' } },
    ],
    [
      'an unknown nested setting',
      { supabase: { ...fixture.supabase, serviceRole: false } },
    ],
    ['an unknown top-level setting', { extra: true }],
  ])('rejects %s', (_label, update) => {
    expect(
      builderPilotSchema.safeParse({ ...fixture, ...update }).success
    ).toBe(false);
  });
});

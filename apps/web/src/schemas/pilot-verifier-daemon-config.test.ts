import { describe, expect, it } from 'vitest';
import { pilotVerifierDaemonConfig } from './pilot-verifier-daemon-config';

const key = Buffer.alloc(32, 1);
const encodedKey = key.toString('base64url');
const nonCanonicalKey = `${encodedKey.slice(0, -1)}F`;
const toolchainDigest = 'a'.repeat(64);
const verifier = {
  port: 18794,
  key: encodedKey,
  databaseUrl: 'postgresql://pilot.example.test/builder',
  ownerId: '4b980177-1761-44d3-98eb-1d5b8058355a',
  merchantId: '2bbd3026-e4a0-471e-ae1e-8d731f87dbaf',
  supabase: { url: 'https://db.example.test', anonKey: 'synthetic-anon' },
  runner: {
    endpoint: 'http://127.0.0.1:18793/v1/execute',
    key: encodedKey,
    toolchainDigest,
  },
  rootDomain: 'mybaci.store',
  previewOrigin: 'https://builder.example.test',
  executionOrigin: 'https://renderer.example.test',
};

describe('pilotVerifierDaemonConfig', () => {
  it('decodes both the verifier and runner operator keys', () => {
    expect(pilotVerifierDaemonConfig.parse(verifier)).toEqual({
      ...verifier,
      key,
      runner: { ...verifier.runner, key },
    });
  });

  it.each([
    { port: 65536 },
    { key: nonCanonicalKey },
    { ownerId: 'invalid' },
    { merchantId: 'invalid' },
    { rootDomain: 'mybaci.store.example.test' },
    { runner: { ...verifier.runner, key: nonCanonicalKey } },
    { runner: { ...verifier.runner, toolchainDigest: 'wrong' } },
    { supabase: { ...verifier.supabase, extra: true } },
    { extra: true },
  ])('rejects invalid verifier update %j', (update) => {
    expect(
      pilotVerifierDaemonConfig.safeParse({ ...verifier, ...update }).success
    ).toBe(false);
  });
});

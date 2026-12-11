import { describe, expect, it } from 'vitest';
import { pilotRunnerDaemonConfig } from './pilot-runner-daemon-config';
import { pilotRunnerPin } from './pilot-runner-pin';
import { pilotVerifierDaemonConfig } from './pilot-verifier-daemon-config';

const key = Buffer.alloc(32, 1);
const encodedKey = key.toString('base64url');
const nonCanonicalKey = `${encodedKey.slice(0, -1)}F`;
const toolchainDigest = 'a'.repeat(64);
const runner = {
  port: 18793,
  key: encodedKey,
  toolchainDigest,
  pinFile: '/synthetic/runner-pin.json',
};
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
const pin = {
  format: 'baci.runner-installation-pin/v1',
  toolchainDigest,
  rootfs: { node24: 'b'.repeat(64), browser: 'c'.repeat(64) },
  runscDigest: 'd'.repeat(64),
  versions: {
    compilerNode: 'v24.11.1',
    captureNode: 'v24.11.1',
    runsc: 'release-20261115.0',
  },
};

describe('pilotRunnerPin', () => {
  it('accepts the installation pin with or without the optional gVisor binary digest', () => {
    expect(pilotRunnerPin.parse(pin)).toEqual(pin);
    const withGvisor = { ...pin, gvisorBinDigest: 'e'.repeat(64) };
    expect(pilotRunnerPin.parse(withGvisor)).toEqual(withGvisor);
  });

  it.each([
    { format: 'baci.runner-installation-pin/v2' },
    { gvisorBinDigest: 'e'.repeat(63) },
    { rootfs: { ...pin.rootfs, browser: 'Z'.repeat(64) } },
    { versions: { ...pin.versions, runsc: 'latest' } },
    { extra: true },
  ])('rejects invalid pin update %j', (update) => {
    expect(pilotRunnerPin.safeParse({ ...pin, ...update }).success).toBe(false);
  });
});

describe('pilotRunnerDaemonConfig', () => {
  it('decodes the operator key and accepts valid port boundaries', () => {
    expect(pilotRunnerDaemonConfig.parse(runner)).toEqual({ ...runner, key });
    for (const port of [1, 65535]) {
      expect(pilotRunnerDaemonConfig.parse({ ...runner, port }).port).toBe(
        port
      );
    }
  });

  it.each([
    { port: 0 },
    { port: 65536 },
    { port: 18793.5 },
    { key: `${encodedKey}=` },
    { key: nonCanonicalKey },
    { toolchainDigest: 'A'.repeat(64) },
    { pinFile: null },
    { extra: true },
  ])('rejects invalid runner update %j', (update) => {
    expect(
      pilotRunnerDaemonConfig.safeParse({ ...runner, ...update }).success
    ).toBe(false);
  });
});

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

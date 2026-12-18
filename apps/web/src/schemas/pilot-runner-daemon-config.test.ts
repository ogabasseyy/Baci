import { describe, expect, it } from 'vitest';
import { pilotRunnerDaemonConfig } from './pilot-runner-daemon-config';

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

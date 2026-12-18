import { describe, expect, it } from 'vitest';
import { pilotRunnerPin } from './pilot-runner-pin';

const toolchainDigest = 'a'.repeat(64);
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

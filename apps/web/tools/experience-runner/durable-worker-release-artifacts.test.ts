// @vitest-environment node
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildValidSyntheticWorkerRelease } from '../../src/lib/experience/verify-worker-release.test-support';
import { createDurableWorkerReleaseArtifacts } from './durable-worker-release-artifacts';

const directories: string[] = [];

afterEach(() => {
  for (const dir of directories.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('durable-worker-release-artifacts', () => {
  it('persists verified Worker releases across instances and rejects tampered envelopes or mismatched re-retains', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baci-durable-worker-'));
    directories.push(dir);
    const release = buildValidSyntheticWorkerRelease('durable-v1');
    const binding = {
      merchantId: 'merchant-a',
      buildId: 'build-1',
      buildDigest: 'a'.repeat(64),
      sourceDigest: 'b'.repeat(64),
    };

    const firstStore = createDurableWorkerReleaseArtifacts(dir);
    firstStore.retain({ ...binding, release });

    const restartedStore = createDurableWorkerReleaseArtifacts(dir);
    const loaded = restartedStore.read(binding);
    expect(loaded.buildDigest).toBe(release.buildDigest);
    expect(loaded.workerCode).toBe(release.workerCode);

    // Idempotent identical re-retain succeeds; different release fails closed
    expect(() => restartedStore.retain({ ...binding, release })).not.toThrow();
    const drifted = buildValidSyntheticWorkerRelease('durable-v2');
    expect(() =>
      restartedStore.retain({ ...binding, release: drifted })
    ).toThrow('BUILD_FAILED');

    // Missing binding throws OUTPUT_NOT_RETAINED
    expect(() =>
      restartedStore.read({ ...binding, buildId: 'missing' })
    ).toThrow('OUTPUT_NOT_RETAINED');

    // Tampered disk envelope fails HMAC verification with BUILD_FAILED
    const jsonFile = readdirSync(dir).find((f) => f.endsWith('.json'));
    expect(jsonFile).toBeDefined();
    writeFileSync(
      join(dir, jsonFile ?? ''),
      JSON.stringify({ payload: '{}', signature: '0'.repeat(64) }),
      { mode: 0o600 }
    );
    expect(() => restartedStore.read(binding)).toThrow('BUILD_FAILED');
  });
});

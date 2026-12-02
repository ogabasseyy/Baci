// @vitest-environment node
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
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

  it('reclaims oldest retained releases automatically when maxEntries is reached', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baci-durable-evict-'));
    directories.push(dir);
    const store = createDurableWorkerReleaseArtifacts(dir, { maxEntries: 2 });
    const r1 = buildValidSyntheticWorkerRelease('evict-1');
    const r2 = buildValidSyntheticWorkerRelease('evict-2');
    const r3 = buildValidSyntheticWorkerRelease('evict-3');
    const mkBinding = (idx: number, ch: string) => ({
      merchantId: 'merchant-a',
      buildId: `build-${idx}`,
      buildDigest: ch.repeat(64),
      sourceDigest: 'f'.repeat(64),
    });

    store.retain({ ...mkBinding(1, '1'), release: r1 });
    const f1 = readdirSync(dir).find((n) => n.endsWith('.json')) ?? '';
    utimesSync(join(dir, f1), 1000, 1000);
    store.retain({ ...mkBinding(2, '2'), release: r2 });
    const f2 =
      readdirSync(dir).find((n) => n.endsWith('.json') && n !== f1) ?? '';
    utimesSync(join(dir, f2), 2000, 2000);
    store.retain({ ...mkBinding(3, '3'), release: r3 });

    expect(() => store.read(mkBinding(1, '1'))).toThrow('OUTPUT_NOT_RETAINED');
    expect(store.read(mkBinding(2, '2')).buildDigest).toBe(r2.buildDigest);
    expect(store.read(mkBinding(3, '3')).buildDigest).toBe(r3.buildDigest);
  });
});

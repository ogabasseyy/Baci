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
import { afterEach, describe, expect, it, vi } from 'vitest';

const fsHooks = vi.hoisted(() => ({
  onBeforeLstat: null as ((target: string) => void) | null,
  onBeforeUnlink: null as ((target: string) => void) | null,
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    lstatSync: ((
      target: Parameters<typeof actual.lstatSync>[0],
      opts?: never
    ) => {
      fsHooks.onBeforeLstat?.(String(target));
      return actual.lstatSync(target, opts);
    }) as typeof actual.lstatSync,
    unlinkSync: ((target: Parameters<typeof actual.unlinkSync>[0]) => {
      fsHooks.onBeforeUnlink?.(String(target));
      return actual.unlinkSync(target);
    }) as typeof actual.unlinkSync,
  };
});

import { buildValidSyntheticWorkerRelease } from '../../src/lib/experience/verify-worker-release.test-support';
import { createDurableWorkerReleaseArtifacts } from './durable-worker-release-artifacts';

const directories: string[] = [];

afterEach(() => {
  fsHooks.onBeforeLstat = null;
  fsHooks.onBeforeUnlink = null;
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

  it('ignores concurrent ENOENT during listRecords and reclaimSpace without throwing QUOTA_EXCEEDED', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baci-durable-race-'));
    directories.push(dir);
    const store = createDurableWorkerReleaseArtifacts(dir, { maxEntries: 1 });
    const r1 = buildValidSyntheticWorkerRelease('race-1');
    const r2 = buildValidSyntheticWorkerRelease('race-2');
    const r3 = buildValidSyntheticWorkerRelease('race-3');
    const mk = (idx: number, ch: string) => ({
      merchantId: 'merchant-a',
      buildId: `race-${idx}`,
      buildDigest: ch.repeat(64),
      sourceDigest: 'e'.repeat(64),
    });

    store.retain({ ...mk(1, '1'), release: r1 });
    const firstJson = readdirSync(dir).find((n) => n.endsWith('.json')) ?? '';

    // 1. Concurrent deletion right before unlinkSync in reclaimSpace still decrements entry count
    fsHooks.onBeforeUnlink = (target) => {
      if (target.endsWith(firstJson)) {
        fsHooks.onBeforeUnlink = null;
        rmSync(target, { force: true });
      }
    };
    expect(() => store.retain({ ...mk(2, '2'), release: r2 })).not.toThrow();
    expect(store.read(mk(2, '2')).buildDigest).toBe(r2.buildDigest);

    // 2. Concurrent deletion between readdirSync and lstatSync in listRecords is skipped cleanly
    const secondJson = readdirSync(dir).find((n) => n.endsWith('.json')) ?? '';
    fsHooks.onBeforeLstat = (target) => {
      if (target.endsWith(secondJson)) {
        fsHooks.onBeforeLstat = null;
        rmSync(target, { force: true });
      }
    };
    expect(() => store.retain({ ...mk(3, '3'), release: r3 })).not.toThrow();
    expect(store.read(mk(3, '3')).buildDigest).toBe(r3.buildDigest);
  });

  it('retains and reads escape-heavy verified releases whose uncompressed JSON exceeds 32 MiB', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baci-durable-escaped-'));
    directories.push(dir);
    const escapedComment = `/* ${'\x01'.repeat(6_000_000)} */\n`;
    const heavyRelease = buildValidSyntheticWorkerRelease(
      'escape-heavy',
      escapedComment
    );
    expect(JSON.stringify(heavyRelease).length).toBeGreaterThan(
      34 * 1024 * 1024
    );
    const binding = {
      merchantId: 'merchant-a',
      buildId: 'build-escaped',
      buildDigest: heavyRelease.buildDigest,
      sourceDigest: heavyRelease.sourceDigest,
    };
    const store = createDurableWorkerReleaseArtifacts(dir);
    store.retain({ ...binding, release: heavyRelease });
    const loaded = store.read(binding);
    expect(loaded.buildDigest).toBe(heavyRelease.buildDigest);
    expect(loaded.workerCode).toBe(heavyRelease.workerCode);
  });
});

import { describe, expect, it } from 'vitest';
import {
  createOrbitExperienceManifest,
  createOrbitInitialAppSource,
  createOrbitPatchedAppSource,
} from './milestone1-orbit-fixture';
import { compileExperienceWorkerRelease } from './storefront-compiler-bridge';

describe('milestone1-orbit-fixture', () => {
  it('compiles both initial and patched Orbit storefront sources into distinct zero-binding Worker releases', async () => {
    const initial = await compileExperienceWorkerRelease({
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
      manifest: createOrbitExperienceManifest(createOrbitInitialAppSource()),
    });
    const patched = await compileExperienceWorkerRelease({
      merchantSlug: 'orbit-gadgets',
      mode: 'full-code',
      hostOrigin: 'https://orbit-gadgets.mybaci.store',
      manifest: createOrbitExperienceManifest(createOrbitPatchedAppSource()),
    });

    expect(initial.bindings).toEqual([]);
    expect(patched.bindings).toEqual([]);
    expect(patched.buildDigest).not.toBe(initial.buildDigest);
    expect(patched.workerCode).toContain('Toggle Orbit Quick-Compare');
  });
});

// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { createTransientOutputStore } from '../../../tools/experience-runner/transient-output-store';
import { installProductionExperiencePilotPreview } from './install-production-experience-pilot-preview';
import { getExperienceOwnerRuntime } from './owner-runtime';
import { createProductionExperiencePilot } from './production-pilot';

it('installs only the pinned pilot owner preview across separate Node bundles', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baci-production-pilot-'));
  const rpc = vi.fn();
  const runnerFetch = vi.fn<typeof fetch>();
  const remoteCapture = vi.fn();
  const hostOrigin = 'https://builder-mcp.usebaci.com';
  const executionOrigin =
    'https://baci-builder-output.ogabassey-ai.workers.dev';
  const config: Parameters<typeof createProductionExperiencePilot>[0] = {
    artifactDirectory: directory,
    canonicalBase: (slug) => `https://${slug}.merchant.test/${slug}`,
    publicClient: { rpc } as never,
    runner: {
      endpoint: 'https://runner.baci-runtime.test/v1/execute',
      key: new Uint8Array(32).fill(1),
      toolchainDigest: 'a'.repeat(64),
      fetch: runnerFetch,
    },
    build: {
      key: new Uint8Array(32).fill(2),
      toolchainDigest: 'a'.repeat(64),
      transient: createTransientOutputStore(),
      recordVerifiedEvidence: vi.fn(),
    },
    bootstrap: vi.fn(),
    hostOrigin,
    executionOrigin,
    merchantId: 'pilot-merchant',
    ownerId: 'pilot-owner',
    remoteCapture,
  };
  const pilot = createProductionExperiencePilot(config);
  let uninstall: (() => void) | undefined;
  try {
    expect(() =>
      createProductionExperiencePilot({
        ...config,
        executionOrigin: 'https://another-worker.ogabassey-ai.workers.dev',
      })
    ).toThrow('INVALID_PILOT_ORIGINS');
    expect(getExperienceOwnerRuntime()).toBeUndefined();
    expect(pilot.owner.approval).toBeUndefined();
    uninstall = installProductionExperiencePilotPreview(pilot);
    vi.resetModules();
    const separateOwnerRuntime = await import('./owner-runtime');
    const separateOriginRuntime = await import('./execution-origin-runtime');
    expect(separateOwnerRuntime.getExperienceOwnerRuntime()).toBe(pilot.owner);
    expect(separateOriginRuntime.getExperienceExecutionOrigin()).toBe(
      executionOrigin
    );
    await expect(
      pilot.owner.createPreviewLaunch(
        {
          merchantId: 'another-merchant',
          supabase: {} as never,
          requestOrigin: hostOrigin,
        },
        { buildId: 'unowned' }
      )
    ).rejects.toThrow('NOT_FOUND');
    await expect(
      pilot.owner.createPreviewLaunch(
        {
          merchantId: 'pilot-merchant',
          supabase: {} as never,
          requestOrigin: 'https://usebaci.com',
        },
        { buildId: 'unowned' }
      )
    ).rejects.toThrow('NOT_FOUND');
    const response = await pilot.deliver(
      new Request(`${executionOrigin}/published/merchant/index.html`)
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(rpc).not.toHaveBeenCalled();
    expect(runnerFetch).not.toHaveBeenCalled();
    expect(remoteCapture).not.toHaveBeenCalled();
    uninstall();
    expect(separateOwnerRuntime.getExperienceOwnerRuntime()).toBeUndefined();
    expect(
      separateOriginRuntime.getExperienceExecutionOrigin()
    ).toBeUndefined();
  } finally {
    uninstall?.();
    pilot.dispose();
    rmSync(directory, { recursive: true, force: true });
  }
});

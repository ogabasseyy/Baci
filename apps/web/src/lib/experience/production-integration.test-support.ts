import { vi } from 'vitest';
import { createTransientOutputStore } from '../../../tools/experience-runner/transient-output-store';
import type { createProductionExperienceIntegration } from './production-integration';

export function fixture(directory: string) {
  const rpc = vi.fn();
  const runnerFetch = vi.fn<typeof fetch>();
  const authenticate = vi.fn();
  const resolveUserClient = vi.fn();
  const settings: Parameters<typeof createProductionExperienceIntegration>[0] =
    {
      hostOrigin: 'https://builder.baci.test',
      executionOrigin: 'https://output.baci-runtime.test',
      canonicalBase: (slug) => `https://${slug}.merchant.test/${slug}`,
      artifactDirectory: directory,
      publicClient: { rpc } as never,
      authenticate,
      resolveUserClient,
      legacyGateway: vi.fn(),
      approval: {
        load: vi.fn(),
        confirm: vi.fn(),
        loadLifecycle: vi.fn(),
        confirmPublication: vi.fn(),
        confirmModeExit: vi.fn(),
      },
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
      recordCapture: vi.fn(),
    };
  return { settings, rpc, runnerFetch, authenticate, resolveUserClient };
}

/** @vitest-environment node */

import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { afterEach, expect, it, vi } from 'vitest';
import {
  composePostHogNextConfig,
  resolvePostHogNextConfigOptions,
} from './compose-posthog-next-config';

afterEach(() => vi.unstubAllEnvs());

it('pins event release mode on sourcemap options unless explicitly overridden', () => {
  expect(resolvePostHogNextConfigOptions(undefined)).toBeUndefined();
  expect(
    resolvePostHogNextConfigOptions({
      personalApiKey: 'phx_test',
      projectId: '123',
      sourcemaps: { enabled: true },
    })
  ).toEqual({
    personalApiKey: 'phx_test',
    projectId: '123',
    sourcemaps: { enabled: true, releaseMode: 'event' },
  });
  expect(
    resolvePostHogNextConfigOptions({
      personalApiKey: 'phx_test',
      projectId: '123',
      sourcemaps: { enabled: true, releaseMode: 'symbol-set' },
    })
  ).toEqual({
    personalApiKey: 'phx_test',
    projectId: '123',
    sourcemaps: { enabled: true, releaseMode: 'symbol-set' },
  });
});

it('resolves a disabled composition without adding upload hooks', async () => {
  const resolve = composePostHogNextConfig({ poweredByHeader: false });
  expect(await resolve(PHASE_PRODUCTION_BUILD)).toEqual({
    poweredByHeader: false,
  });
});

it('resolves actual async PostHog composition for direct callers without a context', async () => {
  vi.stubEnv('TURBOPACK', '1');
  vi.stubEnv('POSTHOG_RELEASE_ID', 'test-release-id');
  const resolve = composePostHogNextConfig(
    { poweredByHeader: false },
    {
      personalApiKey: 'synthetic-source-map-key',
      projectId: '123',
      sourcemaps: { enabled: true, releaseMode: 'event' },
    }
  );
  expect(await resolve(PHASE_PRODUCTION_BUILD)).toEqual(
    expect.objectContaining({
      poweredByHeader: false,
      productionBrowserSourceMaps: true,
      env: expect.objectContaining({
        POSTHOG_RELEASE_ID: 'test-release-id',
      }),
      compiler: expect.objectContaining({
        runAfterProductionCompile: expect.any(Function),
      }),
    })
  );
});

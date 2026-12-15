/** @vitest-environment node */

import { expect, it } from 'vitest';
import { resolvePostHogNextConfigOptions } from './resolve-posthog-next-config-options';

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

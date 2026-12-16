import { afterEach, expect, it, vi } from 'vitest';
import { canvasOrigin } from './canvas-origin';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it.each([
  [false, 'true', 'https://usebaci.com'],
  [true, 'false', 'https://usebaci.com'],
  [true, 'true', 'http://127.0.0.1:43281'],
] as const)('limits local previews to explicit development opt-in %s %s', (dev, flag, origin) => {
  vi.stubGlobal('__DEV__', dev);
  vi.stubEnv('EXPO_PUBLIC_LOCAL_BUILDER_CANVAS', flag);
  expect(canvasOrigin()).toBe(origin);
});

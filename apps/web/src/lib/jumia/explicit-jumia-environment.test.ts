import { afterEach, expect, it, vi } from 'vitest';
import { getExplicitJumiaEnvironment } from './explicit-jumia-environment';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('reads the selected OAuth environment at call time without a staging default', () => {
  for (const value of [undefined, '', ' staging', 'PRODUCTION', 'other']) {
    vi.stubEnv('JUMIA_ENVIRONMENT', value);
    expect(getExplicitJumiaEnvironment()).toBeUndefined();
  }
  for (const value of ['production', 'staging']) {
    vi.stubEnv('JUMIA_ENVIRONMENT', value);
    expect(getExplicitJumiaEnvironment()).toBe(value);
  }
});

it('does not expose a configured environment in a browser', () => {
  vi.stubGlobal('window', {});
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('JUMIA_ENVIRONMENT', 'production');
  expect(getExplicitJumiaEnvironment()).toBeUndefined();
});

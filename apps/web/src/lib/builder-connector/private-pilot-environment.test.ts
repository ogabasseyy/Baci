import { afterEach, expect, it, vi } from 'vitest';
import {
  assertBuilderPilotEnvironmentPair,
  assertPrivateBuilderPilotServerEnvironment,
  isPrivateBuilderPilot,
} from './private-pilot-environment';

afterEach(() => vi.unstubAllEnvs());

it.each([
  [{ NEXT_PUBLIC_ROOT_DOMAIN: 'usebaci.com' }],
  [{ NEXT_PUBLIC_ROOT_DOMAIN: 'usebaci.com', VERCEL: '1' }],
  [{ NEXT_PUBLIC_ROOT_DOMAIN: 'usebaci.com', VERCEL_ENV: 'production' }],
  [
    {
      BUILDER_PRIVATE_PILOT: '1',
      NEXT_PUBLIC_ROOT_DOMAIN: 'builder-mcp.usebaci.com',
    },
  ],
])('accepts a complete primary or pilot environment pair', (environment) => {
  expect(() => assertBuilderPilotEnvironmentPair(environment)).not.toThrow();
});

it.each([
  ['1', 'builder-mcp.usebaci.com', true],
  ['1', 'mcp.usebaci.com', false],
  ['1', undefined, false],
  [undefined, 'builder-mcp.usebaci.com', false],
  ['true', 'builder-mcp.usebaci.com', false],
] as const)('requires the exact pilot flag and host (%s, %s)', (flag, host, expected) => {
  vi.stubEnv('BUILDER_PRIVATE_PILOT', flag);
  vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', host);
  expect(isPrivateBuilderPilot()).toBe(expected);
});

it('allows NODE_ENV and unset server fields', () => {
  expect(() =>
    assertPrivateBuilderPilotServerEnvironment(
      { NODE_ENV: 'production', CLOUDFLARE_API_TOKEN: undefined },
      {}
    )
  ).not.toThrow();
});

it('rejects even blank configured server fields and legacy aliases without including their values', () => {
  expect(() =>
    assertPrivateBuilderPilotServerEnvironment(
      { NODE_ENV: 'production', CLOUDFLARE_API_TOKEN: '' },
      {
        BACI_WORKER_PROFILE: 'hosted-savings-drafts',
        PVB_SECRET_KEY: 'synthetic-private',
      }
    )
  ).toThrow(
    '❌ Invalid environment variables: CLOUDFLARE_API_TOKEN is prohibited in the private builder pilot, BACI_WORKER_PROFILE is prohibited in the private builder pilot, PVB_SECRET_KEY is prohibited in the private builder pilot'
  );
});

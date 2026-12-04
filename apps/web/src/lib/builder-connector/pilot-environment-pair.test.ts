import { expect, it } from 'vitest';
import { assertBuilderPilotEnvironmentPair } from './pilot-environment-pair';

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
  [{ BUILDER_PRIVATE_PILOT: '1', NEXT_PUBLIC_ROOT_DOMAIN: 'usebaci.com' }],
  [{ NEXT_PUBLIC_ROOT_DOMAIN: 'builder-mcp.usebaci.com' }],
  [
    {
      BUILDER_PRIVATE_PILOT: '1',
      NEXT_PUBLIC_ROOT_DOMAIN: 'builder-mcp.usebaci.com',
      VERCEL: '1',
    },
  ],
])('rejects a mismatched or hosted pilot environment', (environment) => {
  expect(() => assertBuilderPilotEnvironmentPair(environment)).toThrow();
});

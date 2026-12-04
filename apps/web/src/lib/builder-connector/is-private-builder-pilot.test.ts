import { afterEach, expect, it, vi } from 'vitest';
import { isPrivateBuilderPilot } from './is-private-builder-pilot';

afterEach(() => vi.unstubAllEnvs());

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

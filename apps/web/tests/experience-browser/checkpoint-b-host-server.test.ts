// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { startCheckpointHost } from './checkpoint-b-host-server';

const execution = 'https://artifacts.baci-offline.invalid';

it('serves the current activation state and a private launch with the pinned frame origin', async () => {
  let active = true;
  const host = await startCheckpointHost({
    executionOrigin: execution,
    hostPort: 0,
    launch: { fixture: 'private' },
    isActive: () => active,
    gateway: { close: vi.fn() },
  });
  try {
    const address = host.address();
    if (!address || typeof address === 'string')
      throw Error('Missing test host');
    const base = `http://127.0.0.1:${address.port}`;
    const launch = await fetch(`${base}/launch`);
    expect(launch.headers.get('content-security-policy')).toContain(
      `frame-src ${execution};`
    );
    expect(launch.headers.get('cache-control')).toBe('no-store');
    expect(launch.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await launch.json()).toEqual({ fixture: 'private' });
    expect(await (await fetch(`${base}/active`)).json()).toEqual({
      active: true,
    });
    active = false;
    expect(await (await fetch(`${base}/active`)).json()).toEqual({
      active: false,
    });
  } finally {
    host.closeAllConnections();
    await new Promise<void>((resolve) => host.close(() => resolve()));
  }
});

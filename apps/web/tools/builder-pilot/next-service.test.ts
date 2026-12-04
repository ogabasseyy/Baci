// @vitest-environment node
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';

const { app, open } = vi.hoisted(() => {
  const handler = vi.fn();
  const app = {
    close: vi.fn(),
    prepare: vi.fn(),
    handler,
    getRequestHandler: () => handler,
  };
  return { app, open: vi.fn(() => app) };
});
vi.mock('next', () => ({ default: open }));

import { openPilotNext } from './next-service';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it('requires explicit dedicated Next configuration', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
  vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'usebaci.com');
  await expect(openPilotNext()).rejects.toThrow(
    'INVALID_BUILDER_PILOT_NEXT_CONFIG'
  );
  expect(app.prepare).not.toHaveBeenCalled();
});

it('passes only the dedicated HTTPS origin to Next and closes with the pilot', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
  vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'builder-mcp.usebaci.com');
  const pilot = await openPilotNext();
  expect(open).toHaveBeenCalledWith(
    expect.objectContaining({
      dev: false,
      hostname: 'builder-mcp.usebaci.com',
      port: 443,
      httpServer: expect.objectContaining({ listening: false }),
    })
  );
  const response = {
    writeHead: vi.fn(),
    end: vi.fn(),
  } as unknown as ServerResponse;
  const request = {
    headers: {
      host: 'wrong.usebaci.com',
      'x-forwarded-host': 'wrong.usebaci.com',
      'x-forwarded-proto': 'http',
      'x-forwarded-port': '80',
    },
  } as IncomingMessage;

  await pilot.nextHandler(request, response);
  expect(response.writeHead).toHaveBeenCalledWith(421, {
    'Cache-Control': 'private, no-store',
  });
  expect(app.handler).not.toHaveBeenCalled();

  request.headers.host = 'builder-mcp.usebaci.com';
  await pilot.nextHandler(request, response);
  expect(app.handler).toHaveBeenCalledWith(request, response);
  expect(request.headers).toEqual({
    host: 'builder-mcp.usebaci.com',
    'x-forwarded-host': 'builder-mcp.usebaci.com',
    'x-forwarded-proto': 'https',
    'x-forwarded-port': '443',
  });

  await pilot.close();
  expect(app.close).toHaveBeenCalledOnce();
});

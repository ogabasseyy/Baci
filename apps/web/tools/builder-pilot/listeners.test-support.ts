import { createServer, request } from 'node:http';
import { vi } from 'vitest';
import { listenPilot } from './listeners';

const executionOrigin = 'https://baci-builder-output.ogabassey-ai.workers.dev';
export const executionHost = new URL(executionOrigin).host;
export const authHost = 'builder-auth.usebaci.com';
const loopback = '127.0.0.1';

export async function reservePort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, loopback, resolve));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw Error('Test port unavailable');
  return {
    port: address.port,
    release: () =>
      new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export function get(
  port: number,
  host: string,
  path: string,
  method = 'GET',
  headers = {}
) {
  return new Promise<{
    status?: number;
    headers: Record<string, unknown>;
    body: string;
  }>((resolve, reject) => {
    const req = request(
      { hostname: loopback, port, path, method, headers: { host, ...headers } },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.once('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, body })
        );
        res.once('error', reject);
      }
    );
    req.once('error', reject);
    req.end();
  });
}

export const originKey = 'A'.repeat(43);
export function fixture() {
  const authRuntime = {
    handler: vi
      .fn<Parameters<typeof listenPilot>[0]['authRuntime']['handler']>()
      .mockImplementation((_req, res) => {
        res.end('auth');
        return Promise.resolve();
      }),
  };
  const mcp = {
    handle: vi
      .fn<Parameters<typeof listenPilot>[0]['mcp']['handle']>()
      .mockImplementation((_req, res) => {
        res.end('mcp');
        return Promise.resolve();
      }),
    close: vi.fn().mockResolvedValue(undefined),
  };
  const pilot = {
    executionOrigin,
    deliver: vi.fn((request: Request) =>
      Promise.resolve(
        new Response(request.method, {
          headers: { 'content-type': 'text/html', 'set-cookie': 'discard=1' },
        })
      )
    ),
  };
  const nextHandler = vi.fn<Parameters<typeof listenPilot>[0]['nextHandler']>(
    (req, res) => {
      res.end(JSON.stringify(req.headers));
    }
  );
  return { authRuntime, mcp, pilot, nextHandler, originKey };
}

export async function openFixture() {
  const [auth, web, output] = await Promise.all([
    reservePort(),
    reservePort(),
    reservePort(),
  ]);
  await Promise.all([auth.release(), web.release(), output.release()]);
  const deps = fixture();
  const close = await listenPilot(deps, {
    auth: auth.port,
    web: web.port,
    output: output.port,
  });
  return { auth, web, output, deps, close };
}

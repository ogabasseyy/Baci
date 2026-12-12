import { createServer } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { startPilotLoopback } from './loopback';

let close: (() => Promise<void>) | undefined;

afterEach(async () => {
  await close?.();
  close = undefined;
});

async function start(
  settings: Omit<Parameters<typeof startPilotLoopback>[0], 'port'>
) {
  const probe = createServer();
  const port = await new Promise<number>((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      if (!address || typeof address === 'string') {
        reject(Error('TCP port was not assigned'));
        return;
      }
      probe.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
  const server = await startPilotLoopback({ ...settings, port });
  close = server.close;
  return `http://127.0.0.1:${port}`;
}

it('accepts only an exact POST route and dispatches bounded UTF-8 with no-store', async () => {
  const handle = vi.fn(async (request: Request, raw: string) =>
    Response.json({
      raw,
      body: await request.text(),
      fixture: request.headers.get('x-fixture'),
    })
  );
  const base = await start({
    paths: ['/v1/build'],
    maxConcurrent: 1,
    inputLimit: 4,
    handle,
  });
  expect((await fetch(`${base}/v1/build`)).status).toBe(404);
  expect(
    (await fetch(`${base}/v1/build?extra`, { method: 'POST' })).status
  ).toBe(404);
  expect(
    (await fetch(`${base}/v1/build`, { method: 'POST', body: 'abcde' })).status
  ).toBe(413);
  expect(
    (
      await fetch(`${base}/v1/build`, {
        method: 'POST',
        body: new Uint8Array([0xff]),
      })
    ).status
  ).toBe(400);
  const result = await fetch(`${base}/v1/build`, {
    method: 'POST',
    headers: { 'x-fixture': 'synthetic' },
    body: 'éé',
  });
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toBe('no-store');
  await expect(result.json()).resolves.toEqual({
    raw: 'éé',
    body: 'éé',
    fixture: 'synthetic',
  });
  expect(handle).toHaveBeenCalledTimes(1);
});

it('responds 413 with an empty no-store body on streamed overflow', async () => {
  const handle = vi.fn();
  const base = await start({
    paths: ['/v1/build'],
    maxConcurrent: 1,
    inputLimit: 4,
    handle,
  });
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(3));
      controller.enqueue(new Uint8Array(2));
      controller.close();
    },
  });
  const result = await fetch(`${base}/v1/build`, {
    method: 'POST',
    body,
    duplex: 'half',
  } as RequestInit);
  expect(result.status).toBe(413);
  expect(result.headers.get('cache-control')).toBe('no-store');
  await expect(result.text()).resolves.toBe('');
  expect(handle).not.toHaveBeenCalled();
});

it('streams requests, rejects excess concurrency, and aborts pending work on close', async () => {
  const entered = Promise.withResolvers<string>();
  const aborted = Promise.withResolvers<void>();
  const handle = vi.fn(async (request: Request, raw: string) => {
    request.signal.addEventListener('abort', () => aborted.resolve(), {
      once: true,
    });
    entered.resolve(await request.text());
    expect(raw).toBe('');
    await aborted.promise;
    return new Response(null, { status: 204 });
  });
  const base = await start({
    paths: ['/v1/execute'],
    maxConcurrent: 1,
    handle,
  });
  const request = fetch(`${base}/v1/execute`, {
    method: 'POST',
    body: 'synthetic payload',
  }).catch(() => null);
  await expect(entered.promise).resolves.toBe('synthetic payload');
  expect((await fetch(`${base}/v1/execute`, { method: 'POST' })).status).toBe(
    429
  );
  await close?.();
  await expect(aborted.promise).resolves.toBeUndefined();
  await expect(request).resolves.toBeNull();
  await expect(
    fetch(`${base}/v1/execute`, { method: 'POST' })
  ).rejects.toThrow();
  await close?.();
});

it('fails before binding an invalid port', async () => {
  await expect(
    startPilotLoopback({
      port: 0,
      paths: ['/v1/execute'],
      maxConcurrent: 1,
      handle: async () => new Response(),
    })
  ).rejects.toThrow('INVALID_PILOT_PORT');
});

it('keeps build and capture time budgets independent on the same listener', async () => {
  const aborted = Promise.withResolvers<void>();
  const base = await start({
    paths: ['/v1/build', '/v1/capture'],
    maxConcurrent: 2,
    inputLimit: 16,
    deadlineMs: (path) => (path === '/v1/build' ? 2000 : 50),
    async handle(request) {
      if (request.url.endsWith('/v1/capture')) {
        await new Promise<void>((resolve) =>
          request.signal.addEventListener('abort', () => resolve(), {
            once: true,
          })
        );
        aborted.resolve();
      } else {
        await aborted.promise;
      }
      return new Response(null, { status: 204 });
    },
  });
  const build = fetch(`${base}/v1/build`, {
    method: 'POST',
    body: 'synthetic',
  });
  await expect(
    fetch(`${base}/v1/capture`, {
      method: 'POST',
      body: 'synthetic',
    })
  ).rejects.toThrow();
  expect((await build).status).toBe(204);
});

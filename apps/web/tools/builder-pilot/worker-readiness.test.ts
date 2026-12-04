// @vitest-environment node
import { createServer } from 'node:http';
import { expect, it, vi } from 'vitest';
import { verifierHost } from './runtime/verifier-wire';
import { waitForPilotWorkers } from './worker-readiness';

const settings = {
  runnerEndpoint: 'https://runner.example.test/v1/execute',
  verifierPort: 18796,
};

it('waits for both configured worker handlers to reject an unsigned probe', async () => {
  let round = 0;
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    expect(url).toBe(settings.runnerEndpoint);
    expect(new Headers(init?.headers).has('host')).toBe(false);
    return new Response(null, { status: round === 0 ? 503 : 401 });
  });
  const probeVerifier = vi.fn(async () => true);
  await waitForPilotWorkers(settings, {
    fetchImpl,
    probeVerifier,
    now: () => round * 1_000,
    pause: async () => {
      round++;
    },
  });
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect(probeVerifier).toHaveBeenCalledTimes(2);
  expect(probeVerifier).toHaveBeenCalledWith(18796);
  for (const [, init] of fetchImpl.mock.calls) {
    expect(init).toMatchObject({
      method: 'POST',
      body: '{}',
      credentials: 'omit',
      redirect: 'error',
    });
    expect(new Headers(init?.headers).has('authorization')).toBe(false);
  }
});

it('fails closed after the runner startup budget if either real handler is absent', async () => {
  let now = 0;
  const fetchImpl = vi.fn<typeof fetch>(
    async (input) =>
      new Response(null, {
        status: String(input) === settings.runnerEndpoint ? 404 : 500,
      })
  );
  await expect(
    waitForPilotWorkers(settings, {
      fetchImpl,
      probeVerifier: async () => true,
      now: () => now,
      pause: async () => {
        now += 60_000;
      },
    })
  ).rejects.toThrow('PILOT_WORKERS_NOT_READY');
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});

it('uses the verifier host header on a real loopback listener', async () => {
  const received: Array<{ host: string | undefined; body: string }> = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      received.push({
        host: request.headers.host,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      response.writeHead(request.headers.host === verifierHost ? 401 : 404);
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string')
      throw Error('TEST_PORT_MISSING');
    await waitForPilotWorkers(
      { ...settings, verifierPort: address.port },
      {
        fetchImpl: (input, init) =>
          String(input) === settings.runnerEndpoint
            ? Promise.resolve(new Response(null, { status: 401 }))
            : fetch(input, init),
      }
    );
    expect(received).toEqual([{ host: verifierHost, body: '{}' }]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

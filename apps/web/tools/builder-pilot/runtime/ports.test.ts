// @vitest-environment node
import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, expect, it, vi } from 'vitest';
import type { BuilderIdentity } from '@/lib/builder-connector/types';
import { getLinkedUser } from '../../builder-auth/user-client';
import { createBuilderPilotRuntimePorts } from './ports';

vi.mock('../../builder-auth/user-client', () => ({ getLinkedUser: vi.fn() }));

const merchantId = '10000000-0000-4000-8000-000000000001';
const buildId = '20000000-0000-4000-8000-000000000002';
const actorUserId = '30000000-0000-4000-8000-000000000003';
const connectionId = '40000000-0000-4000-8000-000000000004';
const previewOrigin = 'https://builder-pilot.example.test';
const verifierKey = new Uint8Array(32).fill(3);
const selection = {
  buildId,
  routeId: 'home',
  idempotencyKey: '50000000-0000-4000-8000-000000000005',
};
const receipt = {
  merchantId,
  jobId: '60000000-0000-4000-8000-000000000006',
  attemptNonce: '70000000-0000-4000-8000-000000000007',
  buildDigest: 'a'.repeat(64),
  receiptDigest: 'b'.repeat(64),
  workerBuildDigest: 'c'.repeat(64),
  hostOrigin: 'https://synthetic.mybaci.store',
};
const capture = {
  evidenceId: '80000000-0000-4000-8000-000000000008',
  buildId,
  buildDigest: receipt.buildDigest,
  previewUrl: `${previewOrigin}/builder/experience/preview?merchant=${merchantId}&build=${buildId}&routeId=home`,
};

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
  vi.clearAllMocks();
});

function settings(verifierPort: number) {
  return {
    runner: {
      endpoint: 'https://runner.example.test/v1/execute',
      key: new Uint8Array(32).fill(1),
      toolchainDigest: 'e'.repeat(64),
    },
    buildKey: new Uint8Array(32).fill(2),
    verifierKey,
    verifierPort,
    previewOrigin,
    supabase: { url: 'https://example.supabase.co', anonKey: 'anon' },
    resolveLinkedAccessToken: vi.fn(
      async (_identity: BuilderIdentity) => 'synthetic.token'
    ),
  };
}

async function fixture(
  reply: (path: string) => { status: number; body?: string } = (path) =>
    path === '/v1/build'
      ? { status: 204 }
      : { status: 200, body: JSON.stringify(capture) }
) {
  const messages: Array<{
    headers: IncomingMessage['headers'];
    path: string;
    body: string;
    method?: string;
  }> = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const message = {
        headers: req.headers,
        path: req.url ?? '',
        body: Buffer.concat(chunks).toString('utf8'),
        method: req.method,
      };
      messages.push(message);
      const response = reply(message.path);
      res.writeHead(response.status);
      res.end(response.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
  );
  const address = server.address();
  if (!address || typeof address === 'string')
    throw Error('Invalid fixture address');
  const config = settings(address.port);
  const ports = createBuilderPilotRuntimePorts(config);
  cleanups.push(ports.close);
  const rpc = vi.fn(async () => ({ data: true, error: null }));
  const ctx = {
    merchantId,
    supabase: {
      rpc,
      auth: {
        getUser: async () => ({
          data: { user: { id: actorUserId } },
          error: null,
        }),
      },
    } as unknown as SupabaseClient,
    identity: {
      actorUserId,
      connectionId,
      grantVersion: 4,
      scopes: new Set(['storefront.write']),
      allowedMerchantIds: [merchantId],
      allowCreateStore: false,
    } satisfies BuilderIdentity,
  };
  vi.mocked(getLinkedUser).mockResolvedValue({
    actorUserId,
    client: ctx.supabase,
    user: { id: actorUserId },
  } as Awaited<ReturnType<typeof getLinkedUser>>);
  return { ports, messages, rpc, ctx, config };
}

it('sends signed, operation-bound loopback messages and rechecks owner grants', async () => {
  const f = await fixture();
  await f.ports.build.recordVerifiedEvidence(receipt, {
    ...f.ctx,
    actorUserId,
  });
  await expect(f.ports.remoteCapture(f.ctx, selection)).resolves.toEqual(
    capture
  );
  expect(f.config.resolveLinkedAccessToken.mock.calls).toEqual([
    [f.ctx.identity, 1_360_000],
    [f.ctx.identity, 30000],
    [f.ctx.identity, 330000],
    [f.ctx.identity, 30000],
  ]);
  expect(f.rpc.mock.calls).toEqual(
    Array(4).fill([
      'experience_require_owner',
      {
        p_merchant: merchantId,
        p_connection: connectionId,
        p_version: 4,
      },
    ])
  );
  expect(f.messages.map((message) => message.path)).toEqual([
    '/v1/build',
    '/v1/capture',
  ]);

  const envelopes = f.messages.map((message) => {
    const kind = message.path.split('/').at(-1);
    expect(message.method).toBe('POST');
    expect(message.headers.host).toBe('verifier.baci-internal.invalid');
    expect(message.headers['x-baci-verifier-signature']).toBe(
      createHmac('sha256', verifierKey)
        .update(`verifier-${kind}/v1\n${message.body}`)
        .digest('hex')
    );
    return JSON.parse(message.body);
  });
  expect(envelopes[0]).toEqual(expect.objectContaining(receipt));
  expect(envelopes[1]).toEqual(
    expect.objectContaining({ ...selection, merchantId })
  );
  for (const envelope of envelopes) {
    expect(envelope).toEqual(
      expect.objectContaining({
        version: 1,
        accessToken: 'synthetic.token',
        actorUserId,
        connectionId,
        grantVersion: 4,
        nonce: expect.stringMatching(/^[a-f0-9]{64}$/),
        expiresAt: expect.any(Number),
      })
    );
    expect(envelope.expiresAt).toBeGreaterThan(Date.now());
  }
  expect(envelopes[0].nonce).not.toBe(envelopes[1].nonce);
});

it('rechecks a long build with renewed linked-user credentials', async () => {
  const f = await fixture();
  const stale = {
    ...f.ctx.supabase,
    auth: {
      getUser: async () => ({ data: { user: null }, error: Error('expired') }),
    },
  } as unknown as SupabaseClient;
  await expect(
    f.ports.build.recordVerifiedEvidence(receipt, {
      ...f.ctx,
      supabase: stale,
    })
  ).resolves.toBeUndefined();
  expect(getLinkedUser).toHaveBeenCalledTimes(2);
  expect(f.config.resolveLinkedAccessToken.mock.calls).toEqual([
    [f.ctx.identity, 1_360_000],
    [f.ctx.identity, 30000],
  ]);
  expect(f.rpc).toHaveBeenCalledTimes(2);
});

it('rechecks capture with a fresh linked-user client after the original JWT expires', async () => {
  const f = await fixture();
  let reads = 0;
  const aging = {
    ...f.ctx.supabase,
    auth: {
      getUser: async () => {
        reads++;
        return reads === 1
          ? { data: { user: { id: actorUserId } }, error: null }
          : { data: { user: null }, error: Error('expired') };
      },
    },
  } as unknown as SupabaseClient;
  await expect(
    f.ports.remoteCapture({ ...f.ctx, supabase: aging }, selection)
  ).resolves.toEqual(capture);
  expect(f.config.resolveLinkedAccessToken.mock.calls).toEqual([
    [f.ctx.identity, 330000],
    [f.ctx.identity, 30000],
  ]);
  expect(getLinkedUser).toHaveBeenCalledOnce();
});

it('rejects missing links, wrong merchant and revoked owner grants before contacting the verifier', async () => {
  const f = await fixture();
  await expect(
    f.ports.remoteCapture({ ...f.ctx, identity: undefined }, selection)
  ).rejects.toThrow('VERIFIER_UNAVAILABLE');
  await expect(
    f.ports.build.recordVerifiedEvidence(
      { ...receipt, merchantId: buildId },
      { ...f.ctx, actorUserId }
    )
  ).rejects.toThrow('VERIFIER_UNAVAILABLE');
  f.rpc.mockResolvedValueOnce({ data: false, error: null });
  await expect(f.ports.remoteCapture(f.ctx, selection)).rejects.toThrow(
    'NOT_FOUND'
  );
  expect(f.messages).toHaveLength(0);
  expect(f.config.resolveLinkedAccessToken).not.toHaveBeenCalled();
});

it.each([
  ['unavailable verifier', { status: 503, body: 'internal detail' }],
  [
    'unexpected preview origin',
    {
      status: 200,
      body: JSON.stringify({
        ...capture,
        previewUrl: 'https://wrong.example.test/',
      }),
    },
  ],
  [
    'wrong build receipt',
    { status: 200, body: JSON.stringify({ ...capture, buildId: merchantId }) },
  ],
  ['oversized verifier response', { status: 200, body: 'x'.repeat(4097) }],
])('fails closed on %s', async (_case, response) => {
  const f = await fixture(() => response);
  await expect(f.ports.remoteCapture(f.ctx, selection)).rejects.toThrow(
    'VERIFIER_UNAVAILABLE'
  );
  expect(f.rpc).toHaveBeenCalledTimes(1);
});

it('rejects an otherwise valid capture if the owner grant changes during the call', async () => {
  const f = await fixture();
  f.rpc
    .mockResolvedValueOnce({ data: true, error: null })
    .mockResolvedValueOnce({ data: false, error: null });
  await expect(f.ports.remoteCapture(f.ctx, selection)).rejects.toThrow(
    'NOT_FOUND'
  );
  expect(f.messages).toHaveLength(1);
  expect(f.rpc).toHaveBeenCalledTimes(2);
});

it('requires distinct keys before opening verifier ports', () => {
  const config = settings(12345);
  expect(() =>
    createBuilderPilotRuntimePorts({
      ...config,
      buildKey: verifierKey,
    })
  ).toThrow('INVALID_PILOT_RUNTIME_CONFIG');
  expect(config.resolveLinkedAccessToken).not.toHaveBeenCalled();
});

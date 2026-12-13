// @vitest-environment node
import { createHmac } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { getLinkedUser } from '../../builder-auth/user-client';
import { createBuilderPilotRuntimePorts } from './ports';
import { portTest } from './ports.test-support';

vi.mock('../../builder-auth/user-client', () => ({ getLinkedUser: vi.fn() }));

const {
  merchantId,
  buildId,
  actorUserId,
  connectionId,
  verifierKey,
  selection,
  receipt,
  capture,
  settings,
  fixture,
} = portTest;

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

it('preserves a verifier busy response for a retryable build attempt', async () => {
  const f = await fixture(() => ({ status: 429, body: '' }));
  await expect(
    f.ports.build.recordVerifiedEvidence(receipt, {
      ...f.ctx,
      actorUserId,
    })
  ).rejects.toThrow('RUNNER_BUSY');
  expect(f.messages).toHaveLength(1);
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

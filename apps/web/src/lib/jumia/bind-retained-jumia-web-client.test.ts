import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createJumiaActionSubmission } from '@/app/api/marketplace/jumia/actions/action-submission';
import { bindRetainedJumiaWebClient } from './bind-retained-jumia-web-client';
import { JumiaClient } from './client';
import { cancelItems } from './fulfillment';
import { JumiaRetainedTransportError } from './jumia-retained-transport';
import { getAllOrders } from './orders';

const reserve = vi.hoisted(() => vi.fn());
const send = vi.hoisted(() => vi.fn());
vi.mock('./jumia-quota-client', () => ({ reserveJumiaRequestSlot: reserve }));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: send,
}));
vi.mock('./jumia-rate-limiter', () => ({ waitForJumiaRequestSlot: vi.fn() }));
vi.mock('@/env', () => ({}));

function createClient(expired = false, persisted = vi.fn()) {
  const update = { eq: vi.fn().mockReturnThis() };
  return new JumiaClient({
    integrationId: 'integration',
    merchantId: 'merchant',
    shopId: 'oauth',
    marketplaceKey: 'oauth',
    environment: 'staging',
    clientId: 'client',
    accessToken: 'current',
    refreshToken: 'refresh',
    tokenExpiresAt: new Date(Date.now() + (expired ? -1 : 3600000)),
    supabase: {
      from: () => ({ update: persisted.mockReturnValue(update) }),
    } as unknown as SupabaseClient,
  });
}

beforeEach(() => {
  vi.stubEnv('JUMIA_ENVIRONMENT', 'staging');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('unmetered')));
  reserve.mockReset().mockImplementation(async () => ({ consume: () => true }));
  send.mockReset().mockImplementation(async () => Response.json({}));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  undefined,
  'invalid',
  'production',
])('rejects unbound deployment environment %s', async (environment) => {
  vi.stubEnv('JUMIA_ENVIRONMENT', environment);
  const client = createClient();
  expect(() =>
    bindRetainedJumiaWebClient(
      client,
      'manual-orders',
      new AbortController().signal
    )
  ).toThrow();
  await expect(client.request('GET', '/orders')).rejects.toMatchObject({
    reason: 'binding',
  });
  expect(fetch).not.toHaveBeenCalled();
  expect(reserve).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it('closes the existing sender after a failed order rebind', async () => {
  const client = createClient();
  const signal = new AbortController().signal;
  bindRetainedJumiaWebClient(client, 'manual-orders', signal);
  expect(() => bindRetainedJumiaWebClient(client, 'actions', signal)).toThrow();
  await expect(client.request('GET', '/orders')).rejects.toMatchObject({
    reason: 'binding',
  });
  expect(send).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('persists rotation when the admission clock expires after dispatch', async () => {
  const persisted = vi.fn();
  const client = createClient(true, persisted);
  bindRetainedJumiaWebClient(
    client,
    'manual-orders',
    new AbortController().signal
  );
  send.mockImplementationOnce(async () => {
    const now = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(now + 30_001);
    return Response.json({
      access_token: 'new',
      refresh_token: 'rotated',
      token_type: 'Bearer',
      expires_in: 3600,
    });
  });
  await client.refreshAccessToken();
  expect(persisted).toHaveBeenCalledWith(
    expect.objectContaining({ refresh_token: 'rotated' })
  );
  expect(send).toHaveBeenCalledOnce();
});

it('meters each page, 401 refresh, retry and item lookup for default OAuth', async () => {
  const client = createClient();
  bindRetainedJumiaWebClient(
    client,
    'manual-orders',
    new AbortController().signal
  );
  const cancelled = vi.fn();
  send
    .mockResolvedValueOnce(
      new Response(new ReadableStream({ cancel: cancelled }), { status: 401 })
    )
    .mockResolvedValueOnce(
      Response.json({
        access_token: 'new',
        token_type: 'Bearer',
        expires_in: 3600,
      })
    )
    .mockResolvedValueOnce(
      Response.json({ orders: [], isLastPage: false, nextToken: 'next' })
    )
    .mockResolvedValueOnce(Response.json({ orders: [], isLastPage: true }));
  await getAllOrders(client);
  await client.request('GET', '/orders/items?orderId=one');
  expect(send.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    '/orders',
    '/token',
    '/orders',
    '/orders',
    '/orders/items',
  ]);
  expect(reserve).toHaveBeenCalledTimes(5);
  expect(cancelled).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  400, 200,
])('discards provider error or oversized %s responses', async (status) => {
  const client = createClient();
  bindRetainedJumiaWebClient(
    client,
    'order-items',
    new AbortController().signal
  );
  const response = Response.json(
    { message: 'private-provider-detail' },
    { status, headers: { 'content-length': '1048577' } }
  );
  send.mockResolvedValueOnce(response);
  await expect(
    client.request('GET', '/orders/items?orderId=one')
  ).rejects.toMatchObject({ status: 502, phase: 'attempted' });
  expect(response.bodyUsed).toBe(true);
});

it.each([
  'manual-orders',
  'order-items',
  'actions',
] as const)('blocks %s when the authority is unavailable', async (scope) => {
  const client = createClient();
  bindRetainedJumiaWebClient(client, scope, new AbortController().signal);
  reserve.mockResolvedValueOnce(null);
  await expect(
    client.request('GET', '/orders/items?orderId=one')
  ).rejects.toMatchObject({ status: 503 });
  expect(send).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('persists rotation after browser cancellation during dispatch and stops before the order read', async () => {
  const persisted = vi.fn();
  const client = createClient(true, persisted);
  const caller = new AbortController();
  bindRetainedJumiaWebClient(client, 'manual-orders', caller.signal);
  send.mockImplementationOnce(async () => {
    caller.abort();
    return Response.json({
      access_token: 'new',
      refresh_token: 'rotated',
      token_type: 'Bearer',
      expires_in: 3600,
    });
  });
  await expect(getAllOrders(client)).rejects.toMatchObject({
    status: 503,
    phase: 'not-sent',
  });
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]?.[1].signal.aborted).toBe(false);
  expect(persisted).toHaveBeenCalledWith(
    expect.objectContaining({ refresh_token: 'rotated' })
  );
  expect(reserve).toHaveBeenCalledOnce();
});

it('cancels even a granted refresh before dispatch', async () => {
  const caller = new AbortController();
  const client = createClient(true);
  bindRetainedJumiaWebClient(client, 'manual-orders', caller.signal);
  reserve.mockResolvedValueOnce({
    consume: () => {
      caller.abort();
      return true;
    },
  });
  await expect(getAllOrders(client)).rejects.toMatchObject({ status: 503 });
  expect(send).not.toHaveBeenCalled();
});

it('rejects an expired permit before proactive refresh', async () => {
  const client = createClient(true);
  bindRetainedJumiaWebClient(
    client,
    'manual-orders',
    new AbortController().signal
  );
  reserve.mockResolvedValueOnce({ consume: () => false });
  await expect(getAllOrders(client)).rejects.toMatchObject({ status: 503 });
  expect(send).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('never retries after an ambiguous reservation for an action', async () => {
  const client = createClient();
  bindRetainedJumiaWebClient(client, 'actions', new AbortController().signal);
  reserve.mockRejectedValueOnce(new Error('timeout'));
  await expect(
    client.request('PUT', '/orders/cancel', undefined, {})
  ).rejects.toMatchObject({ status: 503 });
  expect(reserve).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  { failure: 'reset', reason: 'transport', status: 502 },
  { failure: 'timeout', reason: 'cancelled', status: 408 },
  { failure: 'invalid response shape', reason: 'malformed', status: 502 },
])('warns against retry after an attempted action loses confirmation: $failure', async ({
  failure,
  reason,
  status,
}) => {
  const client = createClient();
  const caller = new AbortController();
  bindRetainedJumiaWebClient(client, 'actions', caller.signal);
  send.mockImplementationOnce(async () => {
    if (failure === 'invalid response shape') {
      return Response.json({ success: { total: 'private-provider-detail' } });
    }
    if (failure === 'timeout') caller.abort();
    throw new Error('private-provider-detail');
  });
  const submission = createJumiaActionSubmission();

  const error = await submission
    .submitMutation(() => cancelItems(client, ['item']))
    .catch((failure: unknown) => failure);

  expect(error).toBeInstanceOf(JumiaRetainedTransportError);
  expect(error).toMatchObject({ phase: 'attempted', reason, status });
  expect(String(error)).not.toContain('private-provider-detail');
  expect(submission.errorMessage(error as JumiaRetainedTransportError)).toBe(
    'Jumia did not confirm this action. Check Jumia before trying again.'
  );
  expect(send).toHaveBeenCalledOnce();
  expect(reserve).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});

it('does not confuse a lost token refresh with an attempted action', async () => {
  const client = createClient(true);
  bindRetainedJumiaWebClient(client, 'actions', new AbortController().signal);
  send.mockRejectedValueOnce(new Error('private-provider-detail'));
  const submission = createJumiaActionSubmission();

  const error = await submission
    .submitMutation(() => cancelItems(client, ['item']))
    .catch((failure: unknown) => failure);

  expect(error).toBeInstanceOf(JumiaRetainedTransportError);
  expect(error).toMatchObject({ phase: 'not-sent', reason: 'credential' });
  expect(String(error)).not.toContain('private-provider-detail');
  expect(submission.errorMessage(error as JumiaRetainedTransportError)).toBe(
    'Unable to submit the Jumia action. No action was sent.'
  );
  expect(send).toHaveBeenCalledOnce();
  expect(new URL(send.mock.calls[0]?.[0]).pathname).toBe('/token');
});

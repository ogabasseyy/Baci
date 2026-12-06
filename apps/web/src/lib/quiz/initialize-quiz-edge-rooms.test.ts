import { expect, it, vi } from 'vitest';
import { initializeQuizEdgeRooms } from './initialize-quiz-edge-rooms';

it.each([
  200, 401, 503,
])('retains the prepared state after a lost acknowledgement followed by HTTP %s', async (status) => {
  const rpc = vi.fn().mockResolvedValue({ error: null });
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new Error('connection closed'))
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, roomCount: 2 }), { status })
    );
  const body = '{"config":{"eventId":"event"}}';
  const result = await initializeQuizEdgeRooms({
    body,
    coordinatorSecret: 'test-coordinator',
    edgeBaseUrl: 'https://edge.example.test',
    eventId: 'event',
    expectedRoomCount: 2,
    fetchImpl,
    mapPrepareRpcError: () => ({
      code: 'prepare-failed',
      message: '',
      ok: false,
    }),
    merchantId: 'merchant',
    rpcArgs: {},
    supabase: { rpc },
  });
  expect(fetchImpl.mock.calls.map(([, request]) => request?.body)).toEqual([
    body,
    body,
  ]);
  expect(result).toEqual(
    status === 200
      ? { ok: true, roomCount: 2 }
      : expect.objectContaining({
          ok: false,
          code:
            status === 401
              ? 'QUIZ_EDGE_INIT_ROOMS_FAILED'
              : 'QUIZ_EDGE_RANK_PROJECTION_PENDING',
        })
  );
  expect(rpc).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
});

it.each([
  { code: 'QUIZ_RANK_PROJECTION_PENDING', hint: '5' },
  { code: 'gateway_busy', hint: 'Fri, 04 Dec 2026 22:00:00 GMT' },
])('returns the Worker retry hint after a single attempt for $code', async ({
  code,
  hint,
}) => {
  const rpc = vi.fn();
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      Response.json({ code }, { status: 503, headers: { 'Retry-After': hint } })
    );
  const result = await initializeQuizEdgeRooms({
    body: '{}',
    coordinatorSecret: 'test-coordinator',
    edgeBaseUrl: 'https://edge.example.test',
    eventId: 'event',
    expectedRoomCount: 256,
    fetchImpl,
    mapPrepareRpcError: () => ({
      code: 'prepare-failed',
      message: '',
      ok: false,
    }),
    merchantId: 'merchant',
    rpcArgs: {},
    supabase: { rpc },
  });
  expect(result).toMatchObject({
    ok: false,
    code: 'QUIZ_EDGE_RANK_PROJECTION_PENDING',
    retryAfter: hint,
  });
  expect(fetchImpl).toHaveBeenCalledOnce();
  expect(rpc).not.toHaveBeenCalled();
});

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { provisionQuizEdgeRooms } from './quiz-edge-provision';
import {
  configureQuizEdge,
  validPayload,
} from './quiz-edge-provision.test-fixtures';

const immediateLaunchToken = '11111111-1111-4111-8111-111111111111';
const payload = { ...validPayload, immediateLaunchToken };
const args = {
  eventId: 'evt-1',
  expectedRoomCount: 2,
  merchantId: 'merch-1',
  launchConfig: {
    immediateDurationSeconds: 300,
    startsAt: '2030-01-01T00:00:00.000Z',
    endsAt: '2030-01-01T00:05:00.000Z',
    maxAttempts: 1,
    mode: 'test' as const,
    questionCount: 1,
    rulesVersion: 'v2-test',
    status: 'active' as const,
    timePerQuestionSeconds: 15,
  },
};
beforeEach(() => {
  configureQuizEdge();
  vi.stubEnv('QUIZ_EDGE_ADMISSION_ENABLED', 'false');
});
afterEach(() => vi.unstubAllEnvs());

it('uses the durable times and identical Worker payload on a later launch request', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: payload, error: null });
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new Error('connection closed'))
    .mockRejectedValueOnce(new Error('connection closed'))
    .mockResolvedValueOnce(Response.json({ ok: true, roomCount: 2 }));
  await expect(
    provisionQuizEdgeRooms({ ...args, fetchImpl, supabase: { rpc } })
  ).resolves.toMatchObject({ code: 'QUIZ_EDGE_RANK_PROJECTION_PENDING' });
  await expect(
    provisionQuizEdgeRooms({
      ...args,
      launchConfig: {
        ...args.launchConfig,
        startsAt: '2030-01-01T00:01:00.000Z',
        endsAt: '2030-01-01T00:06:00.000Z',
      },
      fetchImpl,
      supabase: { rpc },
    })
  ).resolves.toEqual({
    ok: true,
    roomCount: 2,
    preparedTiming: {
      startsAt: new Date(payload.config.startsAtMs).toISOString(),
      endsAt: new Date(payload.config.endsAtMs).toISOString(),
    },
  });
  const prepareArgs = {
    p_event_id: args.eventId,
    p_merchant_id: args.merchantId,
    p_expected_room_count: 2,
    p_duration_seconds: 300,
    p_allow_edge_admission: false,
    p_max_attempts: 1,
    p_mode: 'test',
    p_question_count: 1,
    p_rules_version: 'v2-test',
    p_time_per_question_seconds: 15,
  };
  const prepareRpc = 'prepare_quiz_edge_immediate_launch_v3';
  expect(rpc.mock.calls).toEqual([
    [prepareRpc, prepareArgs],
    [prepareRpc, prepareArgs],
    [
      prepareRpc,
      { ...prepareArgs, p_expected_launch_token: immediateLaunchToken },
    ],
  ]);
  expect(fetchImpl.mock.calls.map(([, request]) => request?.body)).toEqual(
    Array(3).fill(JSON.stringify(validPayload))
  );
});

it.each([
  ['QZ060', 'QUIZ_EDGE_IMMEDIATE_INTENT_MISMATCH'],
  ['QZ076', 'QUIZ_EDGE_IMMEDIATE_WINDOW_EXPIRED'],
  ['QZ077', 'QUIZ_EDGE_ADMISSION_DISABLED'],
])('returns a focused error for %s without calling the Worker', async (dbCode, code) => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: null, error: { code: dbCode } });
  const fetchImpl = vi.fn<typeof fetch>();
  await expect(
    provisionQuizEdgeRooms({ ...args, fetchImpl, supabase: { rpc } })
  ).resolves.toMatchObject({ code, ok: false });
  expect(rpc).toHaveBeenCalledOnce();
  expect(fetchImpl).not.toHaveBeenCalled();
});

it.each([
  { ...payload, immediateLaunchToken: undefined },
  { ...payload, config: { ...payload.config, merchantId: 'other-merchant' } },
  {
    ...payload,
    config: { ...payload.config, endsAtMs: payload.config.endsAtMs + 1000 },
  },
])('rejects incomplete or mismatched prepared timing before dispatch', async (data) => {
  const rpc = vi.fn().mockResolvedValue({ data, error: null });
  const fetchImpl = vi.fn<typeof fetch>();
  await expect(
    provisionQuizEdgeRooms({ ...args, fetchImpl, supabase: { rpc } })
  ).resolves.toMatchObject({
    code: 'QUIZ_EDGE_PROVISION_INVALID_PAYLOAD',
    ok: false,
  });
  expect(rpc).toHaveBeenCalledOnce();
  expect(fetchImpl).not.toHaveBeenCalled();
});

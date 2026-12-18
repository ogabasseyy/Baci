import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isQuizEdgeProvisioningConfigured,
  provisionQuizEdgeRooms,
} from './quiz-edge-provision';
import {
  configureQuizEdge,
  validPayload,
} from './quiz-edge-provision.test-fixtures';

describe('provisionQuizEdgeRooms', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('retries a post-commit rank failure with byte-identical configuration without resetting the draft', async () => {
    configureQuizEdge();
    const rpc = vi.fn().mockResolvedValue({ data: validPayload, error: null });
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ code: 'QUIZ_RANK_PROJECTION_PENDING' }, { status: 503 })
      )
      .mockResolvedValueOnce(Response.json({ ok: true, roomCount: 2 }));
    await expect(
      provisionQuizEdgeRooms({
        eventId: 'evt-1',
        expectedRoomCount: 2,
        fetchImpl,
        merchantId: 'merch-1',
        supabase: { rpc },
      })
    ).resolves.toEqual({ ok: true, roomCount: 2 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0]?.[1]?.body).toBe(
      fetchImpl.mock.calls[1]?.[1]?.body
    );
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'prepare_quiz_edge_rooms_v3',
      'prepare_quiz_edge_rooms_v3',
    ]);
  });

  it('fails closed when edge worker URL or coordinator secret is missing', async () => {
    vi.stubEnv('QUIZ_EDGE_WORKER_URL', undefined);
    vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', undefined);
    expect(isQuizEdgeProvisioningConfigured()).toBe(false);

    const rpc = vi.fn();
    const result = await provisionQuizEdgeRooms({
      eventId: 'evt-1',
      expectedRoomCount: 2,
      merchantId: 'merch-1',
      supabase: { rpc },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('QUIZ_EDGE_NOT_CONFIGURED');
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it('returns QUIZ_BACKEND_MODE_LOCKED when RPC raises QZ060', async () => {
    configureQuizEdge();

    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { code: 'QZ060', message: 'quiz_backend_mode_locked' },
    });

    const result = await provisionQuizEdgeRooms({
      eventId: 'evt-1',
      expectedRoomCount: 2,
      merchantId: 'merch-1',
      supabase: { rpc },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('QUIZ_BACKEND_MODE_LOCKED');
    }
  });

  it('returns a definitive Worker rejection without resetting previously prepared state', async () => {
    configureQuizEdge();

    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: validPayload, error: null })
      .mockResolvedValueOnce({ data: null, error: null });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response('Unauthorized', { status: 401 }));

    const result = await provisionQuizEdgeRooms({
      eventId: 'evt-1',
      expectedRoomCount: 2,
      fetchImpl: fetchMock as unknown as typeof fetch,
      merchantId: 'merch-1',
      supabase: { rpc },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('QUIZ_EDGE_INIT_ROOMS_FAILED');
    }
    expect(rpc).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('retains preparation when Worker acknowledges the wrong room count', async () => {
    configureQuizEdge();

    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: validPayload, error: null })
      .mockResolvedValueOnce({ data: null, error: null });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, roomCount: 1 }), {
        status: 200,
      })
    );

    const result = await provisionQuizEdgeRooms({
      eventId: 'evt-1',
      expectedRoomCount: 2,
      fetchImpl: fetchMock as unknown as typeof fetch,
      merchantId: 'merch-1',
      supabase: { rpc },
    });

    expect(result).toMatchObject({
      code: 'QUIZ_EDGE_RANK_PROJECTION_PENDING',
      ok: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('does not roll back the shared draft when init-rooms returns HTTP 409 QUIZ_PROVISIONING_IN_PROGRESS', async () => {
    configureQuizEdge();

    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: validPayload, error: null });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ code: 'QUIZ_PROVISIONING_IN_PROGRESS' }), {
        status: 409,
      })
    );

    const result = await provisionQuizEdgeRooms({
      eventId: 'evt-1',
      expectedRoomCount: 2,
      fetchImpl: fetchMock as unknown as typeof fetch,
      merchantId: 'merch-1',
      supabase: { rpc },
    });

    expect(result).toMatchObject({
      code: 'QUIZ_EDGE_INIT_ROOMS_IN_PROGRESS',
      ok: false,
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalledWith(
      'reset_quiz_edge_rooms_draft_v2',
      expect.anything()
    );
  });

  it('maps QZ061, QZ003, and 22023 RPC errors to dedicated error codes', async () => {
    configureQuizEdge();

    const notDraft = await provisionQuizEdgeRooms({
      eventId: 'evt-1',
      expectedRoomCount: 2,
      merchantId: 'merch-1',
      supabase: {
        rpc: vi.fn().mockResolvedValue({
          data: null,
          error: { code: 'QZ061', message: 'quiz_event_not_provisionable' },
        }),
      },
    });
    expect(notDraft).toMatchObject({
      code: 'QUIZ_EVENT_NOT_DRAFT',
      ok: false,
    });

    const incompletePool = await provisionQuizEdgeRooms({
      eventId: 'evt-1',
      expectedRoomCount: 2,
      merchantId: 'merch-1',
      supabase: {
        rpc: vi.fn().mockResolvedValue({
          data: null,
          error: { code: 'QZ003', message: 'quiz_question_pool_incomplete' },
        }),
      },
    });
    expect(incompletePool).toMatchObject({
      code: 'QUIZ_QUESTION_POOL_INCOMPLETE',
      ok: false,
    });

    const invalidConfig = await provisionQuizEdgeRooms({
      eventId: 'evt-1',
      expectedRoomCount: 999,
      merchantId: 'merch-1',
      supabase: {
        rpc: vi.fn().mockResolvedValue({
          data: null,
          error: { code: '22023', message: 'quiz_edge_room_count_invalid' },
        }),
      },
    });
    expect(invalidConfig).toMatchObject({
      code: 'QUIZ_EDGE_CONFIG_INVALID',
      ok: false,
    });
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isQuizEdgeProvisioningConfigured,
  provisionQuizEdgeRooms,
} from './quiz-edge-provision';
import {
  configureQuizEdge,
  validPayload,
} from './quiz-edge-provision.test-fixtures';

describe('provisionQuizEdgeRooms manifest preparation', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('calls prepare_quiz_edge_rooms_v3 and POSTs to /api/quiz/admin/init-rooms', async () => {
    configureQuizEdge('https://quiz-edge.example.com/');
    expect(isQuizEdgeProvisioningConfigured()).toBe(true);

    const rpc = vi.fn().mockResolvedValue({ data: validPayload, error: null });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, roomCount: 2 }), {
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

    expect(result).toEqual({ ok: true, roomCount: 2 });
    expect(rpc).toHaveBeenCalledWith('prepare_quiz_edge_rooms_v3', {
      p_event_id: 'evt-1',
      p_expected_room_count: 2,
      p_merchant_id: 'merch-1',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://quiz-edge.example.com/api/quiz/admin/init-rooms');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer coord-secret-xyz'
    );
    expect(JSON.parse(init.body as string)).toEqual(validPayload);
  });

  it('passes only the database-pinned manifest through room initialization', async () => {
    configureQuizEdge('https://quiz-edge.example.com', 'coord-secret');
    const config = {
      ...validPayload.config,
      admissionSettlementVersion: 'v2_edge_manifest',
      mode: 'live',
      maxEntrants: 400,
      deviceCap: 1,
      expectedRoomIds: validPayload.roomIds,
    };
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: { ...validPayload, config }, error: null });
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(Response.json({ ok: true, roomCount: 2 }));
    await provisionQuizEdgeRooms({
      eventId: 'evt-1',
      merchantId: 'merch-1',
      expectedRoomCount: 2,
      fetchImpl,
      supabase: { rpc },
      admissionSettlementVersion: 'v2_edge_manifest',
    });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).config).toEqual(config);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'prepare_quiz_edge_rooms_v3',
      'prepare_quiz_edge_rooms_v3',
    ]);
  });

  it('rejects a manifest payload missing its entrant cap before contacting the worker', async () => {
    configureQuizEdge('https://quiz-edge.example.com', 'coord-secret');
    const config = {
      ...validPayload.config,
      mode: 'live',
      deviceCap: 1,
      admissionSettlementVersion: 'v2_edge_manifest',
      expectedRoomIds: validPayload.roomIds,
    };
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: { ...validPayload, config }, error: null });
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(Response.json({ ok: true, roomCount: 2 }));
    const result = await provisionQuizEdgeRooms({
      eventId: 'evt-1',
      merchantId: 'merch-1',
      expectedRoomCount: 2,
      fetchImpl,
      supabase: { rpc },
      admissionSettlementVersion: 'v2_edge_manifest',
    });
    expect(result.ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('does not roll back the shared draft when a competing request already froze the coordinator before launch', async () => {
    configureQuizEdge();

    let draftBackendMode: 'postgres' | 'edge_rooms' = 'postgres';
    const rpc = vi.fn().mockImplementation(async (fn: string) => {
      if (fn === 'prepare_quiz_edge_rooms_v3') {
        draftBackendMode = 'edge_rooms';
        return { data: validPayload, error: null };
      }
      if (fn === 'reset_quiz_edge_rooms_draft_v2') {
        draftBackendMode = 'postgres';
        return { data: null, error: null };
      }
      return { data: null, error: null };
    });

    // Request A succeeds and freezes the coordinator, while overlapping Request B
    // hits 409 QUIZ_COORDINATOR_ALREADY_FROZEN before Request A invokes launch_quiz_event_v2.
    const fetchA = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, roomCount: 2 }), {
        status: 200,
      })
    );
    const fetchB = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ code: 'QUIZ_COORDINATOR_ALREADY_FROZEN' }),
        {
          status: 409,
        }
      )
    );

    const resA = await provisionQuizEdgeRooms({
      eventId: 'evt-1',
      expectedRoomCount: 2,
      fetchImpl: fetchA as unknown as typeof fetch,
      merchantId: 'merch-1',
      supabase: { rpc },
    });
    expect(resA).toEqual({ ok: true, roomCount: 2 });

    const resB = await provisionQuizEdgeRooms({
      eventId: 'evt-1',
      expectedRoomCount: 2,
      fetchImpl: fetchB as unknown as typeof fetch,
      merchantId: 'merch-1',
      supabase: { rpc },
    });
    expect(resB).toMatchObject({
      code: 'QUIZ_EDGE_COORDINATOR_ALREADY_FROZEN',
      ok: false,
    });
    // Shared draft must remain on edge_rooms so Request A launches on Edge, not Postgres
    expect(draftBackendMode).toBe('edge_rooms');
    expect(rpc).not.toHaveBeenCalledWith(
      'reset_quiz_edge_rooms_draft_v2',
      expect.anything()
    );
  });

  it('restores the winning attempt expected_room_count when an overlapping activation prepared a different count and got 409', async () => {
    configureQuizEdge();

    let dbExpectedRoomCount: number | null = null;
    const rpc = vi
      .fn()
      .mockImplementation(
        async (fn: string, rpcArgs?: Record<string, unknown>) => {
          if (fn === 'prepare_quiz_edge_rooms_v3') {
            const count = Number(rpcArgs?.p_expected_room_count ?? 2);
            dbExpectedRoomCount = count;
            return {
              data: {
                ...validPayload,
                roomIds: Array.from(
                  { length: count },
                  (_, i) => `evt-1:room-${String(i).padStart(4, '0')}`
                ),
              },
              error: null,
            };
          }
          return { data: null, error: null };
        }
      );

    let releaseA: () => void = () => {};
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    let signalAInFlight: () => void = () => {};
    const aInFlight = new Promise<void>((resolve) => {
      signalAInFlight = resolve;
    });

    const fetchA = vi.fn().mockImplementation(async () => {
      signalAInFlight();
      await gateA;
      return new Response(JSON.stringify({ ok: true, roomCount: 4 }), {
        status: 200,
      });
    });
    const fetchB = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ code: 'QUIZ_PROVISIONING_IN_PROGRESS' }), {
        status: 409,
      })
    );

    // A prepares 4 rooms and enters Worker provisioning
    const promiseA = provisionQuizEdgeRooms({
      eventId: 'evt-1',
      expectedRoomCount: 4,
      fetchImpl: fetchA as unknown as typeof fetch,
      merchantId: 'merch-1',
      supabase: { rpc },
    });
    await aInFlight;
    expect(dbExpectedRoomCount).toBe(4);

    // B overlaps with 8 rooms: prepare_quiz_edge_rooms_v3 overwrites DB to 8,
    // then Worker rejects B with 409 QUIZ_PROVISIONING_IN_PROGRESS.
    const resB = await provisionQuizEdgeRooms({
      eventId: 'evt-1',
      expectedRoomCount: 8,
      fetchImpl: fetchB as unknown as typeof fetch,
      merchantId: 'merch-1',
      supabase: { rpc },
    });
    expect(resB).toMatchObject({
      code: 'QUIZ_EDGE_INIT_ROOMS_IN_PROGRESS',
      ok: false,
    });
    expect(dbExpectedRoomCount).toBe(8);

    // A finishes Worker provisioning with 4 rooms -> re-affirms 4 in DB
    releaseA();
    const resA = await promiseA;
    expect(resA).toEqual({ ok: true, roomCount: 4 });
    expect(dbExpectedRoomCount).toBe(4);
  });

  it('forwards launchConfig parameters to prepare_quiz_edge_rooms_v3', async () => {
    configureQuizEdge();

    const rpc = vi.fn().mockResolvedValue({ data: validPayload, error: null });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, roomCount: 2 }), {
        status: 200,
      })
    );

    const result = await provisionQuizEdgeRooms({
      eventId: 'evt-1',
      expectedRoomCount: 2,
      fetchImpl: fetchMock as unknown as typeof fetch,
      launchConfig: {
        endsAt: '2026-11-22T10:05:00.000Z',
        maxAttempts: 3,
        mode: 'test',
        questionCount: 1,
        rulesVersion: 'v2-test',
        startsAt: '2026-11-22T10:00:00.000Z',
        status: 'active',
        timePerQuestionSeconds: 15,
      },
      merchantId: 'merch-1',
      supabase: { rpc },
    });

    expect(result).toEqual({ ok: true, roomCount: 2 });
    expect(rpc).toHaveBeenCalledWith('prepare_quiz_edge_rooms_v3', {
      p_ends_at: '2026-11-22T10:05:00.000Z',
      p_event_id: 'evt-1',
      p_expected_room_count: 2,
      p_max_attempts: 3,
      p_merchant_id: 'merch-1',
      p_mode: 'test',
      p_question_count: 1,
      p_rules_version: 'v2-test',
      p_starts_at: '2026-11-22T10:00:00.000Z',
      p_target_status: 'active',
      p_time_per_question_seconds: 15,
    });
  });
});

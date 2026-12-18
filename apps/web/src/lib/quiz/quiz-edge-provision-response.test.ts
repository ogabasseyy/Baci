import { describe, expect, it, vi } from 'vitest';
import { handleInitRoomsWorkerResponse } from '@/lib/quiz/quiz-edge-provision-response';

const mapPrepareRpcError = (code: string | undefined) => ({
  code: code ?? 'QUIZ_EDGE_PROVISION_FAILED',
  message: 'mapped rpc error',
  ok: false as const,
});

describe('handleInitRoomsWorkerResponse', () => {
  it('classifies HTTP 409 conflict variants', async () => {
    const rpc = vi.fn();

    const inProgress = await handleInitRoomsWorkerResponse({
      eventId: 'evt-1',
      expectedRoomCount: 4,
      mapPrepareRpcError,
      merchantId: 'merch-1',
      response: new Response(
        JSON.stringify({ code: 'QUIZ_PROVISIONING_IN_PROGRESS' }),
        { status: 409 }
      ),
      rpcArgs: { p_event_id: 'evt-1' },
      supabase: { rpc },
    });
    expect(inProgress).toMatchObject({
      code: 'QUIZ_EDGE_INIT_ROOMS_IN_PROGRESS',
      ok: false,
    });

    const frozen = await handleInitRoomsWorkerResponse({
      eventId: 'evt-1',
      expectedRoomCount: 4,
      mapPrepareRpcError,
      merchantId: 'merch-1',
      response: new Response(
        JSON.stringify({ code: 'QUIZ_COORDINATOR_ALREADY_FROZEN' }),
        { status: 409 }
      ),
      rpcArgs: { p_event_id: 'evt-1' },
      supabase: { rpc },
    });
    expect(frozen).toMatchObject({
      code: 'QUIZ_EDGE_COORDINATOR_ALREADY_FROZEN',
      ok: false,
    });

    const superseded = await handleInitRoomsWorkerResponse({
      eventId: 'evt-1',
      expectedRoomCount: 4,
      mapPrepareRpcError,
      merchantId: 'merch-1',
      response: new Response('not json', { status: 409 }),
      rpcArgs: { p_event_id: 'evt-1' },
      supabase: { rpc },
    });
    expect(superseded).toMatchObject({
      code: 'QUIZ_EDGE_INIT_ROOMS_CONFLICT',
      ok: false,
    });

    expect(rpc).not.toHaveBeenCalled();
  });

  it('reports a definitive unauthorized response and treats an invalid acknowledgement as pending', async () => {
    const rpc = vi.fn();

    const httpFail = await handleInitRoomsWorkerResponse({
      eventId: 'evt-1',
      expectedRoomCount: 4,
      mapPrepareRpcError,
      merchantId: 'merch-1',
      response: new Response('Unauthorized', { status: 401 }),
      rpcArgs: { p_event_id: 'evt-1' },
      supabase: { rpc },
    });
    expect(httpFail.ok).toBe(false);
    if (!httpFail.ok) {
      expect(httpFail.code).toBe('QUIZ_EDGE_INIT_ROOMS_FAILED');
    }

    const badAck = await handleInitRoomsWorkerResponse({
      eventId: 'evt-1',
      expectedRoomCount: 4,
      mapPrepareRpcError,
      merchantId: 'merch-1',
      response: new Response(JSON.stringify({ ok: true, roomCount: 2 }), {
        status: 200,
      }),
      rpcArgs: { p_event_id: 'evt-1' },
      supabase: { rpc },
    });
    expect(badAck).toMatchObject({
      code: 'QUIZ_EDGE_RANK_PROJECTION_PENDING',
      ok: false,
    });
  });

  it('re-affirms expected_room_count on 200 ack, tolerates QZ061, and fails closed on other confirm errors', async () => {
    const rpcOk = vi.fn().mockResolvedValue({ data: null, error: null });

    const okRes = await handleInitRoomsWorkerResponse({
      eventId: 'evt-1',
      expectedRoomCount: 4,
      mapPrepareRpcError,
      merchantId: 'merch-1',
      response: new Response(JSON.stringify({ ok: true, roomCount: 4 }), {
        status: 200,
      }),
      rpcArgs: { p_event_id: 'evt-1', p_expected_room_count: 4 },
      supabase: { rpc: rpcOk },
    });
    expect(okRes).toEqual({ ok: true, roomCount: 4 });
    expect(rpcOk).toHaveBeenCalledWith('prepare_quiz_edge_rooms_v3', {
      p_event_id: 'evt-1',
      p_expected_room_count: 4,
    });

    const rpcAlreadyLaunched = vi.fn().mockResolvedValue({
      data: null,
      error: { code: 'QZ061', message: 'already launched' },
    });
    const okQz061 = await handleInitRoomsWorkerResponse({
      eventId: 'evt-1',
      expectedRoomCount: 4,
      mapPrepareRpcError,
      merchantId: 'merch-1',
      response: new Response(JSON.stringify({ ok: true, roomCount: 4 }), {
        status: 200,
      }),
      rpcArgs: { p_event_id: 'evt-1' },
      supabase: { rpc: rpcAlreadyLaunched },
    });
    expect(okQz061).toEqual({ ok: true, roomCount: 4 });

    const rpcFail = vi.fn().mockResolvedValue({
      data: null,
      error: { code: 'QZ060', message: 'locked' },
    });
    const failedConfirm = await handleInitRoomsWorkerResponse({
      eventId: 'evt-1',
      expectedRoomCount: 4,
      mapPrepareRpcError,
      merchantId: 'merch-1',
      response: new Response(JSON.stringify({ ok: true, roomCount: 4 }), {
        status: 200,
      }),
      rpcArgs: { p_event_id: 'evt-1' },
      supabase: { rpc: rpcFail },
    });
    expect(failedConfirm).toMatchObject({ code: 'QZ060', ok: false });
  });
});

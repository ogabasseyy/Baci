import { describe, expect, it, vi } from 'vitest';
import {
  formatRollbackSuffix,
  handleInitRoomsWorkerResponse,
} from '@/lib/quiz/quiz-edge-provision-response';

const mapPrepareRpcError = (code: string | undefined) => ({
  code: code ?? 'QUIZ_EDGE_PROVISION_FAILED',
  message: 'mapped rpc error',
  ok: false as const,
});

describe('handleInitRoomsWorkerResponse', () => {
  it('classifies HTTP 409 conflict variants without calling rollbackDraft', async () => {
    const rollbackDraft = vi.fn().mockResolvedValue(true);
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
      rollbackDraft,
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
      rollbackDraft,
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
      rollbackDraft,
      rpcArgs: { p_event_id: 'evt-1' },
      supabase: { rpc },
    });
    expect(superseded).toMatchObject({
      code: 'QUIZ_EDGE_INIT_ROOMS_CONFLICT',
      ok: false,
    });

    expect(rollbackDraft).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rolls back draft on non-409 HTTP error and on invalid acknowledgement', async () => {
    const rollbackDraft = vi.fn().mockResolvedValue(false);
    const rpc = vi.fn();

    const httpFail = await handleInitRoomsWorkerResponse({
      eventId: 'evt-1',
      expectedRoomCount: 4,
      mapPrepareRpcError,
      merchantId: 'merch-1',
      response: new Response('boom', { status: 503 }),
      rollbackDraft,
      rpcArgs: { p_event_id: 'evt-1' },
      supabase: { rpc },
    });
    expect(httpFail.ok).toBe(false);
    if (!httpFail.ok) {
      expect(httpFail.code).toBe('QUIZ_EDGE_INIT_ROOMS_FAILED');
      expect(httpFail.message).toContain(formatRollbackSuffix(false));
    }

    const badAck = await handleInitRoomsWorkerResponse({
      eventId: 'evt-1',
      expectedRoomCount: 4,
      mapPrepareRpcError,
      merchantId: 'merch-1',
      response: new Response(JSON.stringify({ ok: true, roomCount: 2 }), {
        status: 200,
      }),
      rollbackDraft,
      rpcArgs: { p_event_id: 'evt-1' },
      supabase: { rpc },
    });
    expect(badAck).toMatchObject({
      code: 'QUIZ_EDGE_INIT_ROOMS_FAILED',
      ok: false,
    });
    expect(rollbackDraft).toHaveBeenCalledTimes(2);
  });

  it('re-affirms expected_room_count on 200 ack, tolerates QZ061, and fails closed on other confirm errors', async () => {
    const rollbackDraft = vi.fn();
    const rpcOk = vi.fn().mockResolvedValue({ data: null, error: null });

    const okRes = await handleInitRoomsWorkerResponse({
      eventId: 'evt-1',
      expectedRoomCount: 4,
      mapPrepareRpcError,
      merchantId: 'merch-1',
      response: new Response(JSON.stringify({ ok: true, roomCount: 4 }), {
        status: 200,
      }),
      rollbackDraft,
      rpcArgs: { p_event_id: 'evt-1', p_expected_room_count: 4 },
      supabase: { rpc: rpcOk },
    });
    expect(okRes).toEqual({ ok: true, roomCount: 4 });
    expect(rpcOk).toHaveBeenCalledWith('prepare_quiz_edge_rooms_v2', {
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
      rollbackDraft,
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
      rollbackDraft,
      rpcArgs: { p_event_id: 'evt-1' },
      supabase: { rpc: rpcFail },
    });
    expect(failedConfirm).toMatchObject({ code: 'QZ060', ok: false });
  });
});

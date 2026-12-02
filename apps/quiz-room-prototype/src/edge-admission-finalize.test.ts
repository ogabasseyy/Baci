import { describe, expect, it, vi } from 'vitest';
import { finalizeOriginAdmissionInShards } from './edge-admission-finalize';
import { releaseOriginAdmissionFromShards } from './edge-admission-release';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const DEV_1 = 'a'.repeat(64);

describe('edge-admission-finalize & malformed release responses', () => {
  it('rejects a stale finalizer BEFORE promoting any dependent device/email shards', async () => {
    const promotedShards: string[] = [];
    const getCoordinatorStub = (name: string) => ({
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/internal/edge-claim-purge')) {
          return new Response(
            JSON.stringify({
              deleted: false,
              previous: {
                deviceHash: DEV_1,
                normalizedEmailHash: 'e'.repeat(64),
                checkInRequestId: 'newer-req-id',
                provisional: true,
              },
            }),
            { status: 200 }
          );
        }
        promotedShards.push(name);
        return new Response(JSON.stringify({ ok: true, created: false }), {
          status: 200,
        });
      }) as unknown as typeof fetch,
    });

    await expect(
      finalizeOriginAdmissionInShards({
        getCoordinatorStub,
        eventId: EVENT_ID,
        customerId: 'cust-1',
        checkInRequestId: 'stale-req-id',
        retentionExpiresAtMs: 9_999_999,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_FINALIZE_FAILED',
      status: 409,
    });
    expect(promotedShards).toEqual([]);
  });

  it('rejects malformed first-phase release 2xx bodies instead of returning released: false', async () => {
    const getCoordinatorStub = () => ({
      fetch: vi.fn(async () => {
        return new Response(JSON.stringify({ unexpected: true }), {
          status: 200,
        });
      }) as unknown as typeof fetch,
    });

    await expect(
      releaseOriginAdmissionFromShards({
        getCoordinatorStub,
        eventId: EVENT_ID,
        customerId: 'cust-1',
        checkInRequestId: 'req-1',
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_ADMISSION_ROLLBACK_FAILED',
      status: 503,
    });
  });
});

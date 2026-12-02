import { describe, expect, it, vi } from 'vitest';
import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import { purgeDeletedCustomersFromAdmissionShards } from './edge-admission-privacy-purge';
import { ensureShardAlarmAt } from './edge-admission-purge';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const DEV_HASH = 'a'.repeat(64);

describe('edge-admission-privacy-purge & indefinite retention', () => {
  it('refuses to delete customer metadata when a dependent purge returns a malformed 2xx body', async () => {
    const deletedKeys: string[] = [];
    const getCoordinatorStub = (name: string) => ({
      fetch: vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (name.startsWith('edge-adm-cust:') && body.readOnly) {
          return new Response(
            JSON.stringify({
              deleted: false,
              previous: { deviceHash: DEV_HASH },
            }),
            { status: 200 }
          );
        }
        if (name.startsWith('edge-adm-dev:')) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        deletedKeys.push(String(body.key));
        return new Response(JSON.stringify({ deleted: true }), { status: 200 });
      }) as unknown as typeof fetch,
    });

    await expect(
      purgeDeletedCustomersFromAdmissionShards({
        getCoordinatorStub,
        eventId: EVENT_ID,
        deletedCustomerIds: ['cust-1'],
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_PRIVACY_PURGE_FAILED',
      status: 503,
    });
    expect(deletedKeys).toEqual([]);
  });

  it('skips setAlarm for indefinite fail-closed retention (Number.MAX_SAFE_INTEGER)', async () => {
    const setAlarm = vi.fn();
    const storage = {
      getAlarm: vi.fn(async () => null),
      setAlarm,
    } as unknown as CoordinatorEdgeStorageLike;

    await ensureShardAlarmAt(storage, Number.MAX_SAFE_INTEGER);
    expect(setAlarm).not.toHaveBeenCalled();
  });
});

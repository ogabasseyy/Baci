import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deliverPaidImeiLookup } from './deliver-paid-imei-lookup';

vi.mock('server-only', () => ({}));
const cache = vi.hoisted(() => ({ success: vi.fn(), response: vi.fn() }));
vi.mock('../route-cache-helpers', () => ({
  cacheSuccessfulLookup: cache.success,
  cacheLookupResponse: cache.response,
}));

const LOOKUP = '11111111-1111-4111-8111-111111111111';
const OP = '5b0f2a40-1c1d-4e6b-9a51-2f3c4d5e6f70';
const lookup = {
  id: LOOKUP,
  amount_ngn: 500,
  cached_response: null,
  cached_status: null,
  customer_id: 'c',
  merchant_id: 'm',
  imei_hash: 'h',
  status: 'pending' as const,
  tier: 'simLock' as const,
  device_category: 'smartphone' as const,
};
const submit = vi.fn();
const order: string[] = [];
function deps(overrides: Record<string, unknown> = {}) {
  return {
    claim: vi.fn(async () => ({
      status: 'claimed' as const,
      purpose: 'imei_check' as const,
      purchaseRef: LOOKUP,
      amountKobo: 50000,
      claimToken: 'tok-1',
    })),
    finish: vi.fn(async (_op: string, outcome: string, _token: string) => {
      order.push(`finish:${outcome}`);
      return outcome === 'fulfilled'
        ? ('fulfilled' as const)
        : ('refund_owed' as const);
    }),
    refund: vi.fn(async () => {
      order.push('refund');
      return 'pending' as const;
    }),
    readStatus: vi.fn(async () => 'completed'),
    prepare: vi.fn(async () => ({
      binding: { provider: 'sickw' },
      provider: { submit },
      serviceTier: { checksIncluded: [], name: 'SIM lock' },
    })),
    submitPetrock: vi.fn(async () => {
      order.push('petrock:submit');
      return new Response(JSON.stringify({ status: 'pending' }), {
        status: 202,
      });
    }),
    ...overrides,
  };
}
const base = {
  lookup,
  operationId: OP,
  normalizedImei: '356938035643809',
  supabaseAdmin: {} as never,
  payment: { purpose: 'imei_check', purchaseRef: LOOKUP, amountKobo: 50000 },
};

beforeEach(() => {
  vi.resetAllMocks();
  order.length = 0;
  cache.success.mockImplementation(async () => {
    order.push('cache:completed');
    return new Response(JSON.stringify({ status: 'complete' }), {
      status: 200,
    });
  });
  cache.response.mockImplementation(
    async ({ terminalStatus }: { terminalStatus: string }) => {
      order.push(`cache:${terminalStatus}`);
    }
  );
});

describe('deliverPaidImeiLookup: a Petrock (asynchronous) check', () => {
  const petrock = () =>
    vi.fn(async () => ({
      binding: { provider: 'petrock', costUsd: 0.5 },
      provider: { submit },
      serviceTier: { checksIncluded: [], name: 'SIM lock' },
    }));

  it('places the order once under the claim and leaves the claim for its poller', async () => {
    const d = deps({
      prepare: petrock(),
      readStatus: vi.fn(async () => 'pending_provider'),
    });
    const response = await deliverPaidImeiLookup(base, d);
    expect(response.status).toBe(202);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(d.submitPetrock).toHaveBeenCalledTimes(1);
    expect(d.submitPetrock).toHaveBeenCalledWith(
      expect.objectContaining({
        lookup,
        normalizedImei: '356938035643809',
      })
    );
    // In flight: neither delivered nor refunded here.
    expect(d.finish).not.toHaveBeenCalled();
    expect(d.refund).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('a check priced on Sickw is refunded, never sent to Petrock after the charge', async () => {
    const d = deps({ prepare: petrock() });
    const response = await deliverPaidImeiLookup(
      { ...base, lookup: { ...lookup, provider: 'sickw' as const } },
      d
    );
    expect(response.status).toBe(502);
    expect(d.submitPetrock).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(order).toEqual(['finish:failed', 'refund', 'cache:refunded_error']);
  });

  it('a check priced on Petrock is refunded if it now resolves to Sickw', async () => {
    const d = deps();
    const response = await deliverPaidImeiLookup(
      { ...base, lookup: { ...lookup, provider: 'petrock' as const } },
      d
    );
    expect(response.status).toBe(502);
    expect(submit).not.toHaveBeenCalled();
    expect(d.submitPetrock).not.toHaveBeenCalled();
    expect(order).toEqual(['finish:failed', 'refund', 'cache:refunded_error']);
  });

  it('a check priced on Petrock is ordered on Petrock', async () => {
    const d = deps({
      prepare: petrock(),
      readStatus: vi.fn(async () => 'pending_provider'),
    });
    await deliverPaidImeiLookup(
      { ...base, lookup: { ...lookup, provider: 'petrock' as const } },
      d
    );
    expect(d.submitPetrock).toHaveBeenCalledTimes(1);
  });

  it('records an immediate result as delivered', async () => {
    const d = deps({
      prepare: petrock(),
      readStatus: vi.fn(async () => 'completed'),
      submitPetrock: vi.fn(
        async () =>
          new Response(JSON.stringify({ status: 'complete' }), {
            status: 200,
          })
      ),
    });
    const response = await deliverPaidImeiLookup(base, d);
    expect(response.status).toBe(200);
    expect(d.finish).toHaveBeenCalledWith(OP, 'fulfilled', 'tok-1');
    expect(d.refund).not.toHaveBeenCalled();
  });

  it('an immediate failure is refunded by its finalize, never failed again here', async () => {
    const d = deps({
      prepare: petrock(),
      readStatus: vi.fn(async () => 'refunded_error'),
      submitPetrock: vi.fn(
        async () =>
          new Response(JSON.stringify({ status: 'error' }), { status: 502 })
      ),
    });
    const response = await deliverPaidImeiLookup(base, d);
    expect(response.status).toBe(502);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    // Marked as a PiggyVest refund, so the app ends its re-checks (Codex P2).
    await expect(response.json()).resolves.toEqual({
      status: 'error',
      refund: 'piggyvest_wallet',
    });
    expect(d.finish).not.toHaveBeenCalled();
  });

  it('a submit that throws before the order leaves the claim (a reclaim refunds a still-pending lookup)', async () => {
    const d = deps({
      prepare: petrock(),
      submitPetrock: vi.fn(async () => {
        throw new Error('encryption unavailable');
      }),
    });
    await expect(deliverPaidImeiLookup(base, d)).rejects.toThrow();
    expect(d.finish).not.toHaveBeenCalled();
    expect(d.refund).not.toHaveBeenCalled();
  });

  it.each([
    'provider_submitting',
    'pending_provider',
    'submission_unknown',
  ])('a re-check while the order is %s never claims, orders or refunds', async (status) => {
    const d = deps({ prepare: petrock() });
    const response = await deliverPaidImeiLookup(
      { ...base, lookup: { ...lookup, status } as never },
      d
    );
    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({ status: 'delivering' });
    expect(d.claim).not.toHaveBeenCalled();
    expect(d.submitPetrock).not.toHaveBeenCalled();
    expect(d.refund).not.toHaveBeenCalled();
  });

  it('a reclaim that finds the order placed never places it again or refunds', async () => {
    const d = deps({
      prepare: petrock(),
      claim: vi.fn(async () => ({
        status: 'reclaimed' as const,
        purpose: 'imei_check' as const,
        purchaseRef: LOOKUP,
        amountKobo: 50000,
        claimToken: 'tok-2',
      })),
      readStatus: vi.fn(async () => 'pending_provider'),
    });
    const response = await deliverPaidImeiLookup(base, d);
    expect(response.status).toBe(202);
    expect(d.submitPetrock).not.toHaveBeenCalled();
    expect(d.finish).not.toHaveBeenCalled();
    expect(d.refund).not.toHaveBeenCalled();
  });
});

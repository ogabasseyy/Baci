import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deliverPaidPetrockLookup } from './deliver-paid-petrock-lookup';

vi.mock('server-only', () => ({}));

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
  provider: 'petrock' as const,
  status: 'pending' as const,
  tier: 'simLock' as const,
  device_category: 'smartphone' as const,
};
const input = {
  lookup,
  operationId: OP,
  normalizedImei: '356938035643809',
  supabaseAdmin: {} as never,
  payment: { purpose: 'imei_check', purchaseRef: LOOKUP, amountKobo: 50000 },
};
const prepared = {
  binding: { provider: 'petrock' },
  provider: { submit: vi.fn() },
  serviceTier: { checksIncluded: [], name: 'SIM lock' },
};
const reply = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status });

function deps(
  answer: Response,
  saved: string | null | Error,
  finish = vi.fn(async () => 'fulfilled')
) {
  return {
    claim: vi.fn(),
    finish,
    refund: vi.fn(),
    prepare: vi.fn(),
    readStatus: vi.fn(async () => {
      if (saved instanceof Error) throw saved;
      return saved;
    }),
    submitPetrock: vi.fn(async () => answer),
  };
}

beforeEach(() => vi.clearAllMocks());

describe('deliverPaidPetrockLookup', () => {
  it('places the order once with the lookup, prepared provider and IMEI', async () => {
    const d = deps(reply({ status: 'pending' }, 202), 'pending_provider');
    await deliverPaidPetrockLookup(input, d, 'tok-1', prepared);
    expect(d.submitPetrock).toHaveBeenCalledTimes(1);
    expect(d.submitPetrock).toHaveBeenCalledWith({
      claimToken: 'tok-1',
      lookup,
      normalizedImei: '356938035643809',
      prepared,
    });
  });

  it('records an immediate result as delivered under its claim', async () => {
    const d = deps(reply({ status: 'complete' }, 200), 'completed');
    const response = await deliverPaidPetrockLookup(
      input,
      d,
      'tok-1',
      prepared
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(d.finish).toHaveBeenCalledWith(OP, 'fulfilled', 'tok-1');
    await expect(response.json()).resolves.toEqual({ status: 'complete' });
  });

  it.each([
    ['fails', vi.fn(async () => Promise.reject(new Error('lost')))],
    ['answers a lost claim', vi.fn(async () => 'conflict')],
  ])('answers delivering, not the result, when recording it %s (Muse)', async (_label, finish) => {
    const d = deps(reply({ status: 'complete' }, 200), 'completed', finish);
    const response = await deliverPaidPetrockLookup(
      input,
      d,
      'tok-1',
      prepared
    );
    expect(response.status).toBe(202);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({ status: 'delivering' });
  });

  it('answers the result when the delivery was already recorded', async () => {
    const d = deps(
      reply({ status: 'complete' }, 200),
      'completed',
      vi.fn(async () => 'duplicate')
    );
    const response = await deliverPaidPetrockLookup(
      input,
      d,
      'tok-1',
      prepared
    );
    expect(response.status).toBe(200);
  });

  it('never shows a result whose save is not read back', async () => {
    const d = deps(reply({ status: 'complete' }, 200), new Error('read'));
    const response = await deliverPaidPetrockLookup(
      input,
      d,
      'tok-1',
      prepared
    );
    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toMatchObject({ status: 'pending' });
    expect(d.finish).not.toHaveBeenCalled();
  });

  it.each([
    'refunded_error',
    'refunded_not_found',
  ])('answers a %s failure as a PiggyVest refund, keeping the body and status', async (saved) => {
    const d = deps(
      reply({ code: 'PETROCK_REJECTED', status: 'error', success: false }, 502),
      saved
    );
    const response = await deliverPaidPetrockLookup(
      input,
      d,
      'tok-1',
      prepared
    );
    expect(response.status).toBe(502);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({
      code: 'PETROCK_REJECTED',
      refund: 'piggyvest_wallet',
      status: 'error',
      success: false,
    });
    // The refund was opened by the finalize; nothing is failed again here.
    expect(d.finish).not.toHaveBeenCalled();
  });

  it('marks an unreadable failure body as a refund too', async () => {
    const d = deps(new Response('not json', { status: 502 }), 'refunded_error');
    const response = await deliverPaidPetrockLookup(
      input,
      d,
      'tok-1',
      prepared
    );
    await expect(response.json()).resolves.toEqual({
      refund: 'piggyvest_wallet',
      status: 'error',
    });
  });

  it.each([
    ['pending_provider', 'pending_provider'],
    ['submission_unknown', 'submission_unknown'],
    ['an unreadable status', new Error('read failed')],
  ] as const)('leaves an order that is %s in flight: no finish, no refund marker', async (_label, saved) => {
    const d = deps(
      reply({ lookupId: LOOKUP, status: 'pending', success: true }, 202),
      saved
    );
    const response = await deliverPaidPetrockLookup(
      input,
      d,
      'tok-1',
      prepared
    );
    expect(response.status).toBe(202);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    await expect(response.json()).resolves.not.toHaveProperty('refund');
    expect(d.finish).not.toHaveBeenCalled();
  });

  it.each([
    ['an unreadable status', new Error('read failed')],
    ['a status that still reads in flight', 'provider_submitting'],
  ] as const)('answers a failure with %s as still in flight, not a bare failure (Muse)', async (_label, saved) => {
    const d = deps(
      reply({ code: 'PETROCK_REJECTED', status: 'error', success: false }, 502),
      saved
    );
    const response = await deliverPaidPetrockLookup(
      input,
      d,
      'tok-1',
      prepared
    );
    expect(response.status).toBe(202);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    await expect(response.json()).resolves.toMatchObject({
      lookupId: LOOKUP,
      status: 'pending',
    });
    expect(d.finish).not.toHaveBeenCalled();
  });

  it('raises when the order could not be submitted (the claim stays)', async () => {
    const d = deps(reply({}, 202), 'pending');
    d.submitPetrock.mockRejectedValue(new Error('encryption unavailable'));
    await expect(
      deliverPaidPetrockLookup(input, d, 'tok-1', prepared)
    ).rejects.toThrow();
    expect(d.finish).not.toHaveBeenCalled();
  });
});

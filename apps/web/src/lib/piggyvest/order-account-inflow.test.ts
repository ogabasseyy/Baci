import { describe, expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import type { PiggyvestIntakeClient } from '@/lib/piggyvest/intake-client.types';
import { claimPiggyvestOrderAccountInflow } from './order-account-inflow';

vi.mock('server-only', () => ({}));

const inflow = (recipient: string | null = '3065954060') =>
  ({
    eventType: 'bank-transfer.inflow.success',
    pvb_reference: 'pv-ref-1',
    eventData: {
      amount: 10_000,
      recipient_bank_account_number: recipient ?? undefined,
    },
  }) as never;

const clientReturning = (result: unknown) => {
  const rpc = vi.fn().mockResolvedValue(result);
  return { client: { rpc } as unknown as PiggyvestIntakeClient, rpc };
};

describe('claimPiggyvestOrderAccountInflow', () => {
  it('claims an exact payment into an order account for Ogabassey', async () => {
    const { client, rpc } = clientReturning({
      data: { outcome: 'received' },
      error: null,
    });
    await expect(
      claimPiggyvestOrderAccountInflow(client, inflow())
    ).resolves.toEqual({ kind: 'claimed', outcome: 'received' });
    expect(rpc).toHaveBeenCalledWith('claim_piggyvest_order_account_inflow', {
      p_account_number: '3065954060',
      p_amount_kobo: 10_000,
      p_reference: 'pv-ref-1',
      p_merchant_id: OGABASSEY_MERCHANT_ID,
    });
  });

  it.each([
    'duplicate',
    'review',
  ] as const)('keeps a %s inflow away from wallet handling', async (outcome) => {
    const { client } = clientReturning({ data: { outcome }, error: null });
    await expect(
      claimPiggyvestOrderAccountInflow(client, inflow())
    ).resolves.toEqual({ kind: 'claimed', outcome });
  });

  it('lets a non-order account continue to wallet handling', async () => {
    const { client } = clientReturning({
      data: { outcome: 'none' },
      error: null,
    });
    await expect(
      claimPiggyvestOrderAccountInflow(client, inflow())
    ).resolves.toEqual({ kind: 'none' });
  });

  it('skips the lookup when there is no recipient account', async () => {
    const { client, rpc } = clientReturning({ data: null, error: null });
    await expect(
      claimPiggyvestOrderAccountInflow(client, inflow(null))
    ).resolves.toEqual({ kind: 'none' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('bugfix: a lookup failure throws instead of falling through to wallet crediting', async () => {
    const { client } = clientReturning({
      data: null,
      error: { message: 'down' },
    });
    await expect(
      claimPiggyvestOrderAccountInflow(client, inflow())
    ).rejects.toThrow('PIGGYVEST_ORDER_ACCOUNT_LOOKUP_FAILED');
  });

  it('throws on an unrecognised outcome', async () => {
    const { client } = clientReturning({
      data: { outcome: 'credited' },
      error: null,
    });
    await expect(
      claimPiggyvestOrderAccountInflow(client, inflow())
    ).rejects.toThrow('PIGGYVEST_ORDER_ACCOUNT_LOOKUP_INVALID');
  });
});

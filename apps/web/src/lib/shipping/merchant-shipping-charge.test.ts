import { describe, expect, it, vi } from 'vitest';
import {
  markMerchantShippingChargeForReconciliation,
  refundMerchantShippingCharge,
  reserveMerchantShippingCharge,
} from './merchant-shipping-charge';

describe('merchant shipping charge RPC adapter', () => {
  it('does not imply a merchant debit when reservation fails', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: null, error: { code: '42P10' } });
    await expect(
      reserveMerchantShippingCharge({ rpc } as never, 'o1', 'q1')
    ).rejects.toMatchObject({
      code: 'MERCHANT_WALLET_RESERVATION_FAILED',
      message:
        'Unable to confirm the shipping reservation. Check with support before booking again.',
    });
  });

  it('keeps a camelCase null balanceAfter as null instead of 0', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          chargeId: 'c1',
          chargedAmount: 4500,
          balanceAfter: null,
          status: 'reserved',
        },
      ],
      error: null,
    });
    const result = await reserveMerchantShippingCharge(
      { rpc } as never,
      'o1',
      'q1'
    );
    expect(result.charge.balanceAfter).toBeNull();
  });

  it('keeps a NULL balance_after (platform-funded charge) as null instead of 0', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          charge_id: 'c1',
          charged_amount: 4500,
          balance_after: null,
          status: 'reserved',
        },
      ],
      error: null,
    });
    const result = await reserveMerchantShippingCharge(
      { rpc } as never,
      'o1',
      'q1'
    );
    expect(result.charge).toMatchObject({
      chargeId: 'c1',
      chargedAmount: 4500,
      balanceAfter: null,
    });
  });

  it('generates a 64-character token and normalizes RPC rows', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          charge_id: 'c1',
          charged_amount: 1200,
          balance_after: 800,
          status: 'reserved',
        },
      ],
      error: null,
    });
    const result = await reserveMerchantShippingCharge(
      { rpc } as never,
      'o1',
      'q1'
    );
    expect(rpc).toHaveBeenCalledWith(
      'reserve_merchant_shipping_charge',
      expect.objectContaining({ p_order_id: 'o1', p_quote_id: 'q1' })
    );
    expect(result.charge).toEqual({
      chargeId: 'c1',
      chargedAmount: 1200,
      balanceAfter: 800,
      status: 'reserved',
    });
    expect(result.token).toMatch(/^[0-9a-f]{64}$/);
  });

  it('maps insufficient funds to a stable booking error', async () => {
    const rpc = vi.fn(async (name: string) =>
      name === 'get_merchant_shipping_wallet_balance'
        ? { data: 1200, error: null }
        : { data: null, error: { message: 'MERCHANT_WALLET_INSUFFICIENT' } }
    );
    const from = vi.fn((table: string) => {
      if (table === 'merchant_wallets')
        throw new Error('merchant_wallets is owner-only under RLS');
      const result =
        table === 'orders'
          ? { merchant_id: 'm1', shipping_fee: 4500 }
          : { price: 4500 };
      const query = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: result, error: null }),
      };
      return query;
    });
    await expect(
      reserveMerchantShippingCharge({ rpc, from } as never, 'o1', 'q1')
    ).rejects.toMatchObject({
      code: 'MERCHANT_WALLET_INSUFFICIENT',
      details: {
        availableBalance: 1200,
        chargedAmount: 4500,
        shortfall: 3300,
      },
    });
    expect(rpc).toHaveBeenCalledWith('get_merchant_shipping_wallet_balance', {
      p_merchant_id: 'm1',
    });
  });

  it('omits shortfall details instead of reporting the full price when the balance read fails', async () => {
    const rpc = vi.fn(async (name: string) =>
      name === 'get_merchant_shipping_wallet_balance'
        ? { data: null, error: { code: '42501', message: 'forbidden' } }
        : { data: null, error: { message: 'MERCHANT_WALLET_INSUFFICIENT' } }
    );
    const from = vi.fn((table: string) => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data:
          table === 'orders'
            ? { merchant_id: 'm1', shipping_fee: 4500 }
            : { price: 4500 },
        error: null,
      }),
    }));
    const error = await reserveMerchantShippingCharge(
      { rpc, from } as never,
      'o1',
      'q1'
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      code: 'MERCHANT_WALLET_INSUFFICIENT',
      details: undefined,
    });
  });

  it('surfaces refund and reconciliation RPC failures', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: null, error: { message: 'db down' } });
    await expect(
      refundMerchantShippingCharge({ rpc } as never, 'c1', 't1', 'FAIL')
    ).rejects.toMatchObject({ code: 'MERCHANT_WALLET_REFUND_FAILED' });
    await expect(
      markMerchantShippingChargeForReconciliation(
        { rpc } as never,
        'c1',
        't1',
        'TIMEOUT'
      )
    ).rejects.toMatchObject({ code: 'MERCHANT_WALLET_RECONCILIATION_FAILED' });
  });
});

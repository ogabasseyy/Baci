import { describe, expect, it, vi } from 'vitest';
import {
  certifyPaystackCheckoutCapture,
  lacksPaystackSplitEvidence,
} from './certify-paystack-checkout-capture';

const baseSurcharge = {
  status: 'success',
  reference: 'BAC-DSZWX09QSUY3',
  currency: 'NGN',
  channel: 'bank_transfer',
  amount: 28_880_478,
  requested_amount: 28_680_478,
  fees: 200_000,
  subaccount: { subaccount_code: 'ACCT_store' },
  fees_split: {
    paystack: 200_000,
    integration: 0,
    subaccount: 28_680_478,
  },
};

describe('lacksPaystackSplitEvidence', () => {
  it('flags missing split fields or uncertified surcharge payloads and clears once certified', () => {
    expect(lacksPaystackSplitEvidence('paystack', { status: 'success' })).toBe(
      true
    );
    expect(lacksPaystackSplitEvidence('paystack', { ...baseSurcharge })).toBe(
      true
    );
    expect(
      lacksPaystackSplitEvidence('paystack', {
        ...baseSurcharge,
        baci_paystack_checkout_customer_fee_minor: 200_000,
      })
    ).toBe(false);
    expect(
      lacksPaystackSplitEvidence('paystack', {
        ...baseSurcharge,
        requested_amount: 28_880_478,
      })
    ).toBe(false);
    expect(lacksPaystackSplitEvidence('korapay', { status: 'success' })).toBe(
      false
    );
    expect(
      lacksPaystackSplitEvidence('paystack', {
        ...baseSurcharge,
        amount: '28880478',
        requested_amount: '28680478',
        fees: '200000',
        fees_split: {
          paystack: '200000',
          integration: '0',
          subaccount: '28680478',
        },
      })
    ).toBe(true);
    expect(
      lacksPaystackSplitEvidence('paystack', {
        ...baseSurcharge,
        amount: '28880478',
        requested_amount: '28680478',
        fees: '200000',
        baci_paystack_checkout_customer_fee_minor: 200_000,
      })
    ).toBe(false);
  });
});

describe('certifyPaystackCheckoutCapture', () => {
  it('skips resolver RPC when requested_amount matches amount', async () => {
    const rpc = vi.fn();
    const outcome = await certifyPaystackCheckoutCapture({
      gatewayResponse: { amount: 100_000, requested_amount: 100_000 },
      reference: 'BAC-EQUAL',
      supabase: { rpc } as never,
    });

    expect(outcome).toEqual({ status: 'certified', customerFeeMinor: 0 });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('certifies untracked valid surcharge receipts', async () => {
    const gatewayResponse: Record<string, unknown> = { ...baseSurcharge };
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: null,
    });

    const outcome = await certifyPaystackCheckoutCapture({
      gatewayResponse,
      reference: 'BAC-DSZWX09QSUY3',
      supabase: { rpc } as never,
    });

    expect(outcome).toEqual({
      status: 'certified',
      customerFeeMinor: 200_000,
    });
    expect(gatewayResponse.baci_paystack_checkout_customer_fee_minor).toBe(
      200_000
    );
  });

  it('propagates retry and review states from bound capture resolution', async () => {
    for (const [rpcOutcome, expected] of [
      ['awaiting_evidence', { status: 'retry', reason: 'awaiting_evidence' }],
      ['review', { status: 'review', reason: 'review' }],
      ['unapplied', { status: 'review', reason: 'unapplied' }],
      ['original_replay', { status: 'review', reason: 'original_replay' }],
    ] as const) {
      const rpc = vi.fn().mockResolvedValue({
        data: { outcome: rpcOutcome },
        error: null,
      });
      await expect(
        certifyPaystackCheckoutCapture({
          gatewayResponse: { ...baseSurcharge },
          reference: 'BAC-DSZWX09QSUY3',
          supabase: { rpc } as never,
        })
      ).resolves.toEqual(expected);
    }
  });

  it('normalizes stringified minor amounts before bound RPC routing and unbound certification', async () => {
    const gatewayResponse: Record<string, unknown> = {
      ...baseSurcharge,
      amount: '28880478',
      requested_amount: '28680478',
      fees: '200000',
      fees_split: {
        paystack: '200000',
        integration: '0',
        subaccount: '28680478',
      },
    };
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: null,
    });

    const outcome = await certifyPaystackCheckoutCapture({
      gatewayResponse,
      reference: 'BAC-DSZWX09QSUY3',
      supabase: { rpc } as never,
    });

    expect(rpc).toHaveBeenCalledWith(
      'resolve_paid_order_checkout_capture',
      expect.objectContaining({
        p_reference: 'BAC-DSZWX09QSUY3',
        p_verified: expect.objectContaining({
          amount: 28_880_478,
          requested_amount: 28_680_478,
          fees: 200_000,
        }),
      })
    );
    expect(outcome).toEqual({
      status: 'certified',
      customerFeeMinor: 200_000,
    });
    expect(gatewayResponse.baci_paystack_checkout_customer_fee_minor).toBe(
      200_000
    );
  });

  it('fails closed for review when present minor amounts are non-numeric', async () => {
    const rpc = vi.fn();
    const gatewayResponse: Record<string, unknown> = {
      ...baseSurcharge,
      requested_amount: 'invalid-kobo',
      baci_paystack_checkout_customer_fee_minor: 200_000,
    };

    const outcome = await certifyPaystackCheckoutCapture({
      gatewayResponse,
      reference: 'BAC-DSZWX09QSUY3',
      supabase: { rpc } as never,
    });

    expect(outcome).toEqual({ status: 'review', reason: 'review' });
    expect('baci_paystack_checkout_customer_fee_minor' in gatewayResponse).toBe(
      false
    );
    expect(rpc).not.toHaveBeenCalled();
  });
});

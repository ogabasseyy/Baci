import { expect, it, vi } from 'vitest';
import { verifyGatewayPayment } from './verify-gateway-payment';
import { verifyPaymentReference } from './verify-payment-reference';

vi.mock('./verify-gateway-payment', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, verifyGatewayPayment: vi.fn() };
});

it('rejects an empty reference before starting transaction lookup', async () => {
  const load = vi.fn();
  const finalize = vi.fn();

  expect((await verifyPaymentReference('  ', { load, finalize })).status).toBe(
    400
  );
  expect(load).not.toHaveBeenCalled();
  expect(finalize).not.toHaveBeenCalled();
});

it.each([
  { outcome: 'ready', status: 200 },
  { outcome: 'awaiting_evidence', status: 503 },
])('checks certified surcharge evidence before finalizing ($outcome)', async ({
  outcome,
  status,
}) => {
  const reference = 'BAC-123';
  const gatewayResponse = {
    id: 12345,
    reference,
    domain: 'test',
    amount: 517_767,
    requested_amount: 500_000,
    fees: 17_767,
    currency: 'NGN',
    status: 'success',
  };
  vi.mocked(verifyGatewayPayment).mockResolvedValueOnce({
    gatewayResponse,
    status: 'success',
    success: true,
  });
  const rpc = vi.fn().mockResolvedValue({
    data: {
      outcome,
      ...(outcome === 'ready' ? { customerFeeMinor: 17_767 } : {}),
    },
    error: null,
  });
  const supabase = {
    rpc,
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi
            .fn()
            .mockResolvedValue({ data: { payment_status: 'unpaid' } }),
        })),
      })),
    })),
  };
  const load = vi.fn().mockResolvedValue({
    ok: true,
    supabase,
    transaction: {
      amount: 5000,
      currency: 'NGN',
      gateway: 'paystack',
      gateway_reference: reference,
      metadata: null,
      order_id: 'synthetic-order',
      status: 'pending',
    },
  });
  const finalize = vi.fn().mockResolvedValue(Response.json({ success: true }));
  const response = await verifyPaymentReference(reference, { load, finalize });

  expect(response.status).toBe(status);
  expect(rpc).toHaveBeenCalledWith(
    'resolve_paid_order_checkout_capture',
    expect.objectContaining({
      p_reference: reference,
    })
  );
  if (outcome === 'ready') {
    expect(finalize).toHaveBeenCalledWith(
      expect.objectContaining({
        gatewayResponse: expect.objectContaining({
          baci_paystack_checkout_customer_fee_minor: 17_767,
        }),
      })
    );
  } else {
    expect(finalize).not.toHaveBeenCalled();
  }
});

it('returns an unavailable lookup without attempting settlement', async () => {
  const unavailable = Response.json(
    { error: 'Verification unavailable' },
    { status: 503 }
  );
  const load = vi.fn().mockResolvedValue({ ok: false, response: unavailable });
  const finalize = vi.fn();

  expect(await verifyPaymentReference(' BAC-123 ', { load, finalize })).toBe(
    unavailable
  );
  expect(load).toHaveBeenCalledWith('BAC-123');
  expect(finalize).not.toHaveBeenCalled();
});

it('certifies valid unbound Paystack surcharge orders before amount check and finalization', async () => {
  const reference = 'BAC-DSZWX09QSUY3';
  const gatewayResponse = {
    id: 12345,
    reference,
    domain: 'live',
    amount: 28_880_478,
    requested_amount: 28_680_478,
    fees: 200_000,
    currency: 'NGN',
    status: 'success',
    channel: 'bank_transfer',
    subaccount: { subaccount_code: 'ACCT_store' },
    fees_split: {
      paystack: 200_000,
      integration: 0,
      subaccount: 28_680_478,
    },
  };
  vi.mocked(verifyGatewayPayment).mockResolvedValueOnce({
    gatewayResponse,
    status: 'success',
    success: true,
  });
  const rpc = vi.fn().mockResolvedValue({
    data: null,
    error: null,
  });
  const supabase = {
    rpc,
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi
            .fn()
            .mockResolvedValue({ data: { payment_status: 'unpaid' } }),
        })),
      })),
    })),
  };
  const load = vi.fn().mockResolvedValue({
    ok: true,
    supabase,
    transaction: {
      amount: 286804.78,
      currency: 'NGN',
      gateway: 'paystack',
      gateway_reference: reference,
      metadata: null,
      order_id: 'order-1',
      status: 'pending',
    },
  });
  const finalize = vi.fn().mockResolvedValue(Response.json({ success: true }));
  const response = await verifyPaymentReference(reference, { load, finalize });

  expect(response.status).toBe(200);
  expect(finalize).toHaveBeenCalledWith(
    expect.objectContaining({
      gatewayResponse: expect.objectContaining({
        baci_paystack_checkout_customer_fee_minor: 200_000,
      }),
    })
  );
});

it('fails closed with amount_mismatch when an unbound Paystack surcharge splits inconsistently', async () => {
  const reference = 'BAC-DSZWX09QSUY3-BAD';
  const gatewayResponse = {
    id: 12345,
    reference,
    domain: 'live',
    amount: 28_880_478,
    requested_amount: 28_680_478,
    fees: 200_000,
    currency: 'NGN',
    status: 'success',
    subaccount: { subaccount_code: 'ACCT_store' },
    fees_split: {
      paystack: 100_000,
      integration: 0,
      subaccount: 28_780_478,
    },
  };
  vi.mocked(verifyGatewayPayment).mockResolvedValueOnce({
    gatewayResponse,
    status: 'success',
    success: true,
  });
  const supabase = {
    rpc: vi.fn().mockResolvedValue({
      data: null,
      error: null,
    }),
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi
            .fn()
            .mockResolvedValue({ data: { payment_status: 'unpaid' } }),
        })),
      })),
    })),
  };
  const load = vi.fn().mockResolvedValue({
    ok: true,
    supabase,
    transaction: {
      amount: 286804.78,
      currency: 'NGN',
      gateway: 'paystack',
      gateway_reference: reference,
      metadata: null,
      order_id: 'order-1',
      status: 'pending',
    },
  });
  const finalize = vi.fn();
  const response = await verifyPaymentReference(reference, { load, finalize });
  const body = await response.json();

  expect(response.status).toBe(400);
  expect(body.code).toBe('amount_mismatch');
  expect(finalize).not.toHaveBeenCalled();
});
it('uses the stored merchant and order for direct Kora verification', async () => {
  const reference = 'BAC-OGK-ABCDEFGHIJKL-0bafe22156d2698c';
  const builder = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: null }),
  };
  const load = vi.fn().mockResolvedValue({
    ok: true,
    supabase: { from: () => builder },
    transaction: {
      gateway: 'korapay',
      gateway_reference: reference,
      amount: '5000',
      merchant_id: 'store',
      order_id: 'order-1',
      status: 'pending',
    },
  });
  vi.mocked(verifyGatewayPayment).mockResolvedValueOnce({
    success: false,
    error: 'unconfirmed',
  });
  await verifyPaymentReference(reference, { load, finalize: vi.fn() });
  expect(verifyGatewayPayment).toHaveBeenCalledWith('korapay', reference, {
    merchantId: 'store',
    orderId: 'order-1',
    amount: 5000,
  });
});
it('requires an exact shared Kora amount before finalizing a signed-in order', async () => {
  const reference = 'BAC-ABCDEFGHIJKL';
  const builder = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: null }),
  };
  const load = vi.fn().mockResolvedValue({
    ok: true,
    supabase: { from: () => builder },
    transaction: {
      gateway: 'korapay',
      gateway_reference: reference,
      amount: 1000,
      currency: 'NGN',
      merchant_id: 'store',
      order_id: 'order-1',
      status: 'pending',
    },
  });
  vi.mocked(verifyGatewayPayment).mockResolvedValueOnce({
    success: true,
    status: 'success',
    gatewayResponse: { amount: 999.99, currency: 'NGN', fee: 15 },
  });
  const finalize = vi.fn();
  expect(
    await (await verifyPaymentReference(reference, { load, finalize })).json()
  ).toMatchObject({ code: 'amount_mismatch' });
  expect(finalize).not.toHaveBeenCalled();
});

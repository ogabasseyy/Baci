import { randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const TEST_PROOF_SECRET = randomBytes(16).toString('hex');
const rpcMock = vi.fn();
const verifyGatewayMock = vi.fn();
const getVerifiedAmountMock = vi.fn();
vi.mock('@/env', () => ({
  getSupabaseServiceRoleKey: () => TEST_PROOF_SECRET,
}));
vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({ rpc: rpcMock }),
}));
vi.mock('@/app/api/payments/verify/verify-gateway-payment', () => ({
  verifyGatewayPayment: (...args: unknown[]) => verifyGatewayMock(...args),
  getVerifiedAmount: (...args: unknown[]) => getVerifiedAmountMock(...args),
}));

import { GET } from './route';

const VALID_TOKEN = 'pfm_0123456789abcdef0123456789abcdef';

describe('GET /api/storefront/pay-for-me/[token]/verify', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getVerifiedAmountMock.mockReturnValue(null);
  });
  it('returns 400 when reference is missing', async () => {
    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/verify`
    );
    const res = await GET(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(400);
  });

  it('returns 200 success when snapshot is already completed, paid, and inventory confirmed', async () => {
    rpcMock.mockResolvedValueOnce({
      data: [
        {
          transaction_id: 'tx-1',
          order_id: 'ord-1',
          merchant_id: 'mer-1',
          amount: 150000,
          currency: 'NGN',
          transaction_status: 'completed',
          gateway: 'paystack',
          gateway_reference: 'BAC-123456',
          order_number: 'ORD-1001',
          order_payment_status: 'paid',
          order_shipping_status: 'processing',
          order_total: 150000,
          inventory_confirmed: true,
        },
      ],
      error: null,
    });

    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/verify?reference=BAC-123456`
    );
    const res = await GET(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: true,
      status: 'success',
      orderNumber: 'ORD-1001',
    });
  });

  it('flags provider-confirmed pending payment for wedge sweep without finalizing', async () => {
    rpcMock
      .mockResolvedValueOnce({
        data: [
          {
            transaction_id: 'tx-2',
            order_id: 'ord-1',
            merchant_id: 'mer-1',
            amount: 150000,
            currency: 'NGN',
            transaction_status: 'pending',
            gateway: 'paystack',
            gateway_reference: 'BAC-999999',
            order_number: 'ORD-1001',
            order_payment_status: 'pending',
            order_shipping_status: 'pending',
            order_total: 150000,
            inventory_confirmed: false,
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: true, error: null });
    verifyGatewayMock.mockResolvedValueOnce({
      success: true,
      status: 'success',
      gatewayResponse: { amount: 15000000, currency: 'NGN' },
    });
    getVerifiedAmountMock.mockReturnValueOnce({
      amount: 150000,
      currency: 'NGN',
    });

    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/verify?reference=BAC-999999`
    );
    const res = await GET(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: false,
      status: 'pending',
    });
    expect(rpcMock).toHaveBeenCalledWith(
      'flag_pay_for_me_payment_provider_confirmed',
      {
        p_token: VALID_TOKEN,
        p_gateway_reference: 'BAC-999999',
        p_proof: expect.objectContaining({
          version: 'pay-for-me-confirm:v1',
          scope: 'pay_for_me_provider_confirm',
          signature: expect.stringMatching(/^[0-9a-f]{64}$/),
        }),
      }
    );
  });

  it('retires a provider-verified terminal failed or abandoned attempt before returning failed', async () => {
    rpcMock
      .mockResolvedValueOnce({
        data: [
          {
            transaction_id: 'tx-3',
            order_id: 'ord-1',
            merchant_id: 'mer-1',
            amount: 150000,
            currency: 'NGN',
            transaction_status: 'pending',
            gateway: 'paystack',
            gateway_reference: 'BAC-ABANDONED-1',
            order_number: 'ORD-1001',
            order_payment_status: 'pending',
            order_shipping_status: 'pending',
            order_total: 150000,
            inventory_confirmed: false,
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: true, error: null });
    verifyGatewayMock.mockResolvedValueOnce({
      success: true,
      status: 'abandoned',
      gatewayResponse: {},
    });

    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/verify?reference=BAC-ABANDONED-1`
    );
    const res = await GET(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: false,
      status: 'failed',
      providerStatus: 'abandoned',
    });
    expect(rpcMock).toHaveBeenCalledWith('mark_pay_for_me_payment_failed', {
      p_token: VALID_TOKEN,
      p_gateway_reference: 'BAC-ABANDONED-1',
      p_terminal_status: 'abandoned',
      p_proof: expect.objectContaining({
        version: 'pay-for-me-fail:v1',
        scope: 'pay_for_me_provider_failed',
        signature: expect.stringMatching(/^[0-9a-f]{64}$/),
      }),
    });
  });

  it('keeps status pending if retiring the terminal failed attempt fails in DB', async () => {
    rpcMock
      .mockResolvedValueOnce({
        data: [
          {
            transaction_id: 'tx-4',
            order_id: 'ord-1',
            merchant_id: 'mer-1',
            amount: 150000,
            currency: 'NGN',
            transaction_status: 'pending',
            gateway: 'paystack',
            gateway_reference: 'BAC-FAIL-ERR',
            order_number: 'ORD-1001',
            order_payment_status: 'pending',
            order_shipping_status: 'pending',
            order_total: 150000,
            inventory_confirmed: false,
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: { message: 'db error' } });
    verifyGatewayMock.mockResolvedValueOnce({
      success: true,
      status: 'failed',
      gatewayResponse: {},
    });

    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/verify?reference=BAC-FAIL-ERR`
    );
    const res = await GET(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: false,
      status: 'pending',
    });
  });

  it('fails closed without minting provider-confirmed proof when gateway success lacks a parsable amount', async () => {
    rpcMock.mockResolvedValueOnce({
      data: [
        {
          transaction_id: 'tx-5',
          order_id: 'ord-1',
          merchant_id: 'mer-1',
          amount: 150000,
          currency: 'NGN',
          transaction_status: 'pending',
          gateway: 'paystack',
          gateway_reference: 'BAC-NO-AMT',
          order_number: 'ORD-1001',
          order_payment_status: 'pending',
          order_shipping_status: 'pending',
          order_total: 150000,
          inventory_confirmed: false,
        },
      ],
      error: null,
    });
    verifyGatewayMock.mockResolvedValueOnce({
      success: true,
      status: 'success',
      gatewayResponse: { currency: 'NGN' },
    });

    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/verify?reference=BAC-NO-AMT`
    );
    const res = await GET(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: false,
      status: 'pending',
    });
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).not.toHaveBeenCalledWith(
      'flag_pay_for_me_payment_provider_confirmed',
      expect.anything()
    );
  });
});

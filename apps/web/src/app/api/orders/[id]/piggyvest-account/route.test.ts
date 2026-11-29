import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  csrf: vi.fn(),
  getMerchant: vi.fn(),
  rpc: vi.fn(),
  reserve: vi.fn(),
  killed: vi.fn(),
  apiConfig: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: mocks.authenticate,
}));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: mocks.csrf }));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: mocks.getMerchant,
}));
vi.mock('@/env', () => ({ getPiggyvestApiConfig: mocks.apiConfig }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('@/lib/piggyvest/piggyvest-kill-switch', () => ({
  isPiggyvestKilled: mocks.killed,
}));
vi.mock('@/lib/piggyvest/wallet-funding', () => ({
  reservePiggyvestDisposableAccount: mocks.reserve,
}));

import { PiggyvestApiError } from '@/lib/piggyvest/client';
import { GET, POST } from './route';

const ORDER_ID = '550e8400-e29b-41d4-a716-446655440000';
const params = (id = ORDER_ID) => ({ params: Promise.resolve({ id }) });
const req = (method: 'GET' | 'POST') =>
  new NextRequest(`http://localhost/api/orders/${ORDER_ID}/piggyvest-account`, {
    method,
  });

const created = {
  outcome: 'created',
  reference: 'BACI-PVINV-ABC',
  amount_kobo: 4_000_000,
  expiry_minutes: 1440,
  wallet_id: 'wallet-1',
};

function signIn(merchantId: string | null = OGABASSEY_MERCHANT_ID) {
  mocks.authenticate.mockResolvedValue({
    user: { id: 'user-1' },
    supabase: { rpc: mocks.rpc },
    error: null,
  });
  mocks.getMerchant.mockResolvedValue(merchantId ? { merchantId } : null);
}

describe('POST /api/orders/[id]/piggyvest-account', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.csrf.mockResolvedValue({ valid: true });
    mocks.killed.mockReturnValue(false);
    mocks.apiConfig.mockReturnValue({ token: 'synthetic' });
    signIn();
  });

  it('returns 401 when unauthenticated', async () => {
    mocks.authenticate.mockResolvedValue({
      user: null,
      supabase: null,
      error: 'x',
    });
    expect((await POST(req('POST'), params())).status).toBe(401);
  });

  it('returns 403 for a non-Ogabassey merchant without touching the database', async () => {
    signIn('11111111-1111-4111-8111-111111111111');
    const response = await POST(req('POST'), params());
    expect(response.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('returns 400 for a malformed order id', async () => {
    expect((await POST(req('POST'), params('nope'))).status).toBe(400);
  });

  it('refuses with 503 when the kill switch is on', async () => {
    mocks.killed.mockReturnValue(true);
    const response = await POST(req('POST'), params());
    expect(response.status).toBe(503);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it('reserves an exact-only account for a created request', async () => {
    mocks.rpc.mockResolvedValue({ data: created, error: null });
    mocks.reserve.mockResolvedValue({
      status: 'initiated',
      reference: 'BACI-PVINV-ABC',
    });
    const response = await POST(req('POST'), params());
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ status: 'pending' });
    expect(mocks.rpc).toHaveBeenCalledWith('request_piggyvest_order_account', {
      p_order_id: ORDER_ID,
    });
    expect(mocks.reserve).toHaveBeenCalledWith(
      { token: 'synthetic' },
      {
        walletId: 'wallet-1',
        name: 'Ogabassey',
        expiryMinutes: 1440,
        expectedAmountKobo: 4_000_000,
        reference: 'BACI-PVINV-ABC',
        paymentPolicy: 'EXACT_ONLY',
      }
    );
  });

  it('closes the request and answers a safe error when the provider refuses', async () => {
    mocks.rpc
      .mockResolvedValueOnce({ data: created, error: null })
      .mockResolvedValueOnce({ data: true, error: null });
    mocks.reserve.mockRejectedValue(
      new PiggyvestApiError(
        'PIGGYVEST_REQUEST_ERROR',
        'PiggyVest says expiry too long',
        400,
        true
      )
    );
    const response = await POST(req('POST'), params());
    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body.code).toBe('ACCOUNT_NUMBER_UNAVAILABLE');
    expect(JSON.stringify(body).toLowerCase()).not.toContain('piggyvest');
    expect(mocks.rpc).toHaveBeenLastCalledWith(
      'fail_piggyvest_order_account_request',
      { p_reference: 'BACI-PVINV-ABC' }
    );
  });

  it('keeps the request open when the provider outcome is indeterminate', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: created, error: null });
    mocks.reserve.mockRejectedValue(
      new PiggyvestApiError('PIGGYVEST_NETWORK_ERROR', 'timeout')
    );
    expect((await POST(req('POST'), params())).status).toBe(502);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('keeps the request open when the provider answered something unparseable', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: created, error: null });
    mocks.reserve.mockRejectedValue(
      new PiggyvestApiError(
        'PIGGYVEST_REQUEST_ERROR',
        'PiggyVest returned a non-JSON response',
        200,
        false
      )
    );
    const response = await POST(req('POST'), params());
    expect(response.status).toBe(502);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    new PiggyvestApiError('PIGGYVEST_RELAY_UNAVAILABLE', 'relay down'),
    new PiggyvestApiError('PIGGYVEST_AUTH_ERROR', 'rejected', 401),
    new Error('validation before send'),
  ])('closes the request on a proven-not-sent or refused failure', async (failure) => {
    mocks.rpc
      .mockResolvedValueOnce({ data: created, error: null })
      .mockResolvedValueOnce({ data: true, error: null });
    mocks.reserve.mockRejectedValue(failure);
    expect((await POST(req('POST'), params())).status).toBe(502);
    expect(mocks.rpc).toHaveBeenLastCalledWith(
      'fail_piggyvest_order_account_request',
      { p_reference: 'BACI-PVINV-ABC' }
    );
  });

  it('treats a synchronous ready answer as pending and never writes an account', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: created, error: null });
    mocks.reserve.mockResolvedValue({
      status: 'ready',
      reference: 'BACI-PVINV-ABC',
      account_details: {
        account_number: '3000000009',
        account_name: 'Acme/Ogabassey',
        bank_name: 'POCKET',
      },
    });
    const response = await POST(req('POST'), params());
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ status: 'pending' });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('request_piggyvest_order_account', {
      p_order_id: ORDER_ID,
    });
  });

  it('short-circuits to the active account without calling the provider', async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        outcome: 'active',
        account_number: '3000000001',
        bank_name: 'POCKET',
        account_name: 'Acme/Ogabassey',
        expires_at: '2026-11-29T10:00:00Z',
      },
      error: null,
    });
    const response = await POST(req('POST'), params());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: 'active',
      account_number: '3000000001',
    });
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it('answers pending without calling the provider', async () => {
    mocks.rpc.mockResolvedValue({ data: { outcome: 'pending' }, error: null });
    const response = await POST(req('POST'), params());
    expect(await response.json()).toEqual({ status: 'pending' });
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it('maps an ineligible order to 400', async () => {
    mocks.rpc.mockResolvedValue({
      data: { outcome: 'ineligible', reason: 'order_closed' },
      error: null,
    });
    expect((await POST(req('POST'), params())).status).toBe(400);
  });

  it('tells staff a GIG-prepaid order cannot use a one-time account and reserves nothing', async () => {
    mocks.rpc.mockResolvedValue({
      data: { outcome: 'ineligible', reason: 'shipping_funding' },
      error: null,
    });
    const response = await POST(req('POST'), params());
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('ORDER_SHIPPING_PREPAID');
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it('refuses a new account while an earlier payment awaits confirmation', async () => {
    mocks.rpc.mockResolvedValue({
      data: { outcome: 'ineligible', reason: 'payment_received' },
      error: null,
    });
    const response = await POST(req('POST'), params());
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.code).toBe('ORDER_PAYMENT_RECEIVED');
    expect(JSON.stringify(body).toLowerCase()).not.toContain('piggyvest');
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it('maps a database authorization failure to 403 without raw details', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'forbidden' },
    });
    const response = await POST(req('POST'), params());
    expect(response.status).toBe(403);
    expect(JSON.stringify(await response.json())).not.toContain('42501');
  });
});

describe('GET /api/orders/[id]/piggyvest-account', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    signIn();
  });

  it('returns 403 for a non-Ogabassey merchant', async () => {
    signIn('11111111-1111-4111-8111-111111111111');
    expect((await GET(req('GET'), params())).status).toBe(403);
  });

  it('returns the polled status', async () => {
    mocks.rpc.mockResolvedValue({ data: { status: 'pending' }, error: null });
    const response = await GET(req('GET'), params());
    expect(await response.json()).toEqual({ status: 'pending' });
    expect(mocks.rpc).toHaveBeenCalledWith(
      'get_piggyvest_order_account_status',
      {
        p_order_id: ORDER_ID,
      }
    );
  });
});

import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@/lib/logger';

const { authenticate, csrf, resolveMerchant, rpc } = vi.hoisted(() => ({
  authenticate: vi.fn(),
  csrf: vi.fn(),
  resolveMerchant: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({ authenticateApiRequest: authenticate }));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: csrf }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
vi.mock('@/lib/resolve-wallet-top-up-merchant', () => ({
  resolveWalletTopUpMerchant: resolveMerchant,
}));

import { GET, POST } from './route';

const merchantId = 'a0a0a0a0-9a00-4000-8000-000000000001';
const url =
  'https://ogabassey.com/api/storefront/customer/savings/santa?merchantSlug=ogabassey';

function submitLetter(letter = 'My Santa letter') {
  return POST(
    new NextRequest(url, {
      body: JSON.stringify({ letter }),
      method: 'POST',
    })
  );
}

describe('Santa savings customer boundary', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    authenticate.mockResolvedValue({
      user: { id: 'customer-auth' },
      supabase: { rpc },
    });
    csrf.mockResolvedValue({ valid: true });
    resolveMerchant.mockResolvedValue({ id: merchantId });
  });

  it('returns server-owned campaign status for the signed-in merchant', async () => {
    const campaign = {
      phase: 'upcoming',
      plan: null,
      opensOn: '2026-12-07',
      deadline: '2026-12-25',
      today: '2026-12-05',
      autoDebitEnabled: false,
    };
    rpc.mockResolvedValue({
      data: { ...campaign, privateData: 'not a campaign field' },
      error: null,
    });
    const response = await GET(new NextRequest(url));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual(campaign);
    expect(rpc).toHaveBeenCalledWith('get_santa_savings_campaign', {
      p_merchant_id: merchantId,
    });
  });

  it('requires auth before any read', async () => {
    authenticate.mockResolvedValue({ error: 'Not authenticated' });
    expect((await GET(new NextRequest(url))).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    'GET',
    'POST',
  ] as const)('returns 401 when the database session is unavailable during %s', async (method) => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'authentication_required' },
    });
    const request = new NextRequest(
      url,
      method === 'POST'
        ? { method, body: JSON.stringify({ letter: 'My Santa letter.' }) }
        : { method }
    );
    const response =
      method === 'POST' ? await POST(request) : await GET(request);

    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('keeps other database authorization failures forbidden', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'Permission denied.' },
    });
    expect((await GET(new NextRequest(url))).status).toBe(403);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('passes only the letter and optional good deed to the savings RPC', async () => {
    const receipt = { decision: 'review', verifiedAmount: 950 };
    rpc.mockResolvedValue({ data: receipt, error: null });
    const response = await POST(
      new NextRequest(url, {
        body: JSON.stringify({
          letter: 'Please consider my device.',
          goodDeed: 'I helped a neighbour.',
        }),
        method: 'POST',
      })
    );
    expect(await response.json()).toEqual(receipt);
    expect(rpc).toHaveBeenCalledWith('submit_santa_savings_letter', {
      p_good_deed: 'I helped a neighbour.',
      p_letter: 'Please consider my device.',
      p_merchant_id: merchantId,
    });
  });

  it('rejects a caller-supplied balance or verdict', async () => {
    const response = await POST(
      new NextRequest(url, {
        body: JSON.stringify({
          letter: 'My letter',
          decision: 'approved',
          saved: 1_000_000,
        }),
        method: 'POST',
      })
    );
    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
    expect(resolveMerchant).not.toHaveBeenCalled();
  });

  it('rejects invalid CSRF before resolving a merchant', async () => {
    csrf.mockResolvedValue({ valid: false });
    const response = await submitLetter();
    expect(response.status).toBe(403);
    expect(resolveMerchant).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('does not expose a database error when campaign lookup fails', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: {
        code: 'PRIVATE_RECIPIENT_CODE',
        message: 'internal query detail',
      },
    });
    const response = await GET(new NextRequest(url));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Santa Savings is temporarily unavailable.',
    });
    expect(logger.error).toHaveBeenCalledExactlyOnceWith({
      message: 'Santa Savings request failed',
      stage: 'read_campaign',
      merchantId,
    });
  });

  it('does not treat a Santa token from an unexpected SQLSTATE as a customer conflict', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: '23514', message: 'SANTA_GOAL_CHANGED' },
    });
    const response = await submitLetter();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Santa Savings is temporarily unavailable.',
    });
    expect(logger.error).toHaveBeenCalledExactlyOnceWith({
      message: 'Santa Savings request failed',
      stage: 'submit_letter',
      merchantId,
      code: '23514',
    });
  });

  it.each([
    {
      run: () => GET(new NextRequest(url)),
      stage: 'campaign_response',
      data: { phase: 'open', plan: { internalAuditField: 'private details' } },
    },
    {
      run: submitLetter,
      stage: 'letter_response',
      data: { decision: 'approved' },
    },
  ])('logs $stage for a malformed RPC result', async ({ run, stage, data }) => {
    rpc.mockResolvedValue({ data, error: null });
    const response = await run();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'Santa Savings is temporarily unavailable.',
    });
    expect(logger.error).toHaveBeenCalledExactlyOnceWith({
      message: 'Santa Savings request failed',
      stage,
      merchantId,
    });
  });

  it.each([
    { failureMock: resolveMerchant, stage: 'resolve_merchant', logged: {} },
    { failureMock: rpc, stage: 'submit_letter', logged: { merchantId } },
  ])('logs a thrown $stage failure without exception details', async ({
    failureMock,
    stage,
    logged,
  }) => {
    failureMock.mockRejectedValue({
      message: 'private customer data',
      code: 'ABCDE',
    });
    const response = await submitLetter();
    expect(response.status).toBe(500);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(logger.error).toHaveBeenCalledExactlyOnceWith({
      message: 'Santa Savings request failed',
      stage,
      ...logged,
    });
  });

  it.each([
    ' \n ',
    'a'.repeat(1501),
  ])('rejects a blank or over-length letter before RPC execution', async (letter) => {
    const response = await submitLetter(letter);
    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('reports database letter validation as a customer-correctable error', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'SANTA_INVALID_LETTER' },
    });
    const response = await submitLetter('<b>My letter</b>');
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 'SANTA_INVALID_LETTER',
    });
    expect(rpc).toHaveBeenCalledWith('submit_santa_savings_letter', {
      p_good_deed: null,
      p_letter: '<b>My letter</b>',
      p_merchant_id: merchantId,
    });
  });

  it.each([
    'SANTA_CAMPAIGN_CLOSED',
    'SANTA_GOAL_CHANGED',
    'SANTA_TARGET_NOT_REACHED',
    'SANTA_GOOD_DEED_REQUIRED',
    'SANTA_LETTER_ALREADY_SUBMITTED',
  ])('returns the letter conflict %s', async (code) => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: code },
    });
    const response = await submitLetter();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code,
    });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('returns a missing plan without treating it as a letter conflict', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'SANTA_GOAL_REQUIRED' },
    });
    const response = await submitLetter();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      code: 'SANTA_GOAL_REQUIRED',
      error: 'Create a Santa challenge plan first.',
    });
  });
});

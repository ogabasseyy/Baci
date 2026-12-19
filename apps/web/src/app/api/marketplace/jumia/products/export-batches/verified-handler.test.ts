import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as retired } from '../export/route';
import { POST } from './route';

const { rpc, authenticate, csrf, merchant, permit } = vi.hoisted(() => ({
  rpc: vi.fn(),
  authenticate: vi.fn(),
  csrf: vi.fn(),
  merchant: vi.fn(),
  permit: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: authenticate,
  hasPermission: permit,
}));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: csrf }));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: merchant,
  toUserAccess: (value: unknown) => value,
}));

const uuid = 'c4485970-8a52-4687-95d9-84984b37129f';
const references = {
  merchantId: uuid,
  integrationId: uuid,
  selectionId: uuid,
  sourceCategoryId: uuid,
  jumiaCategoryCode: '42',
};
const digest = `jumia-exact-batch-v1:${'a'.repeat(64)}`;
const input = { ...references, digest, idempotencyKey: 'synthetic-test-key' };
const request = (body: object) =>
  new NextRequest('https://synthetic.test', {
    method: 'POST',
    body: JSON.stringify(body),
  });

describe('verified Jumia batch handoff', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    authenticate.mockResolvedValue({ user: { id: uuid }, supabase: { rpc } });
    csrf.mockResolvedValue({ valid: true });
    merchant.mockResolvedValue({ merchantId: uuid });
    permit.mockReturnValue(true);
  });

  it('sends only authenticated references and the exact confirmation to SQL for persisted replay', async () => {
    rpc.mockResolvedValue({
      data: {
        batch_id: uuid,
        total_items: 2,
        status: 'cancelled',
        replayed: true,
      },
      error: null,
    });
    const response = await POST(request(input));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      batchId: uuid,
      totalItems: 2,
      status: 'cancelled',
      replayed: true,
    });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'handoff_jumia_export_batch_v1',
      {
        p_request: input,
      }
    );
  });

  it.each([
    references,
    input,
  ])('distinguishes oversized intents from stale reviews for %o', async (body) => {
    rpc.mockResolvedValue({
      error: {
        code: '22023',
        message: 'Jumia export intent exceeds bounded request limits',
      },
    });
    const response = await POST(request(body));
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({
      code: 'JUMIA_BATCH_TOO_LARGE',
    });
  });

  it('does not call SQL with browser-controlled source values', async () => {
    expect(
      (await POST(request({ ...input, items: [{ sellerSku: 'forged' }] })))
        .status
    ).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('does not call SQL without tenant authorization or CSRF', async () => {
    permit.mockReturnValue(false);
    expect((await POST(request(input))).status).toBe(403);
    csrf.mockResolvedValue({ valid: false });
    expect((await POST(request(input))).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('retires the old route without interpreting the legacy body', async () => {
    expect((await retired(request({ legacy: true }))).status).toBe(410);
    expect(rpc).not.toHaveBeenCalled();
    expect(merchant).not.toHaveBeenCalled();
  });

  it('authenticates the retired route before looking at CSRF', async () => {
    authenticate.mockResolvedValue({ user: null, supabase: null });
    csrf.mockResolvedValue({ valid: false });
    expect((await retired(request({ legacy: true }))).status).toBe(401);
    expect(csrf).not.toHaveBeenCalled();
  });
});

import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { resolveAuthMock, createProductMock } = vi.hoisted(() => ({
  resolveAuthMock: vi.fn(),
  createProductMock: vi.fn(),
}));

vi.mock('@/lib/merchant-agent/auth-context', () => ({
  resolveMerchantAgentAuthContext: resolveAuthMock,
}));

vi.mock('@/lib/merchant-agent/product-helpers', () => ({
  createMerchantAgentProduct: createProductMock,
}));

import { POST } from './route';

const IDEM_KEY = '44444444-4444-4444-8444-444444444444';
const MOCK_CTX = {
  merchantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  userId: '11111111-1111-4111-8111-111111111111',
};

describe('POST /api/merchant/agent/actions/create-product', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveAuthMock.mockResolvedValue({ ok: true, context: MOCK_CTX });
  });

  it('passes through auth/pilot failures without invoking product creation', async () => {
    resolveAuthMock.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ error: 'Not found' }, { status: 404 }),
    });
    const res = await POST(
      new NextRequest(
        'http://localhost/api/merchant/agent/actions/create-product',
        { method: 'POST', body: '{}' }
      )
    );
    expect(res.status).toBe(404);
    expect(createProductMock).not.toHaveBeenCalled();
  });

  it('returns 400 on malformed JSON and invalid product drafts', async () => {
    const badJsonRes = await POST(
      new NextRequest(
        'http://localhost/api/merchant/agent/actions/create-product',
        { method: 'POST', body: 'not-json' }
      )
    );
    expect(badJsonRes.status).toBe(400);

    const invalidRes = await POST(
      new NextRequest(
        'http://localhost/api/merchant/agent/actions/create-product',
        {
          method: 'POST',
          body: JSON.stringify({
            idempotencyKey: IDEM_KEY,
            name: '',
            price: -5,
          }),
        }
      )
    );
    expect(invalidRes.status).toBe(400);
    expect(createProductMock).not.toHaveBeenCalled();
  });

  it('returns 201 for created products, 200 for replays, and maps helper errors', async () => {
    const validBody = JSON.stringify({
      idempotencyKey: IDEM_KEY,
      name: 'USB-C Cable',
      price: 5500,
      stockQuantity: 10,
    });

    createProductMock.mockResolvedValueOnce({
      ok: true,
      data: { outcome: 'created', productId: 'prod-1', name: 'USB-C Cable' },
    });
    const createdRes = await POST(
      new NextRequest(
        'http://localhost/api/merchant/agent/actions/create-product',
        { method: 'POST', body: validBody }
      )
    );
    expect(createdRes.status).toBe(201);

    createProductMock.mockResolvedValueOnce({
      ok: true,
      data: { outcome: 'replayed', productId: 'prod-1', name: 'USB-C Cable' },
    });
    const replayRes = await POST(
      new NextRequest(
        'http://localhost/api/merchant/agent/actions/create-product',
        { method: 'POST', body: validBody }
      )
    );
    expect(replayRes.status).toBe(200);

    createProductMock.mockResolvedValueOnce({
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      error: 'Missing products:create permission',
    });
    const forbiddenRes = await POST(
      new NextRequest(
        'http://localhost/api/merchant/agent/actions/create-product',
        { method: 'POST', body: validBody }
      )
    );
    expect(forbiddenRes.status).toBe(403);
  });
});

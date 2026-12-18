import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { resolveAuthMock, createOrderMock } = vi.hoisted(() => ({
  resolveAuthMock: vi.fn(),
  createOrderMock: vi.fn(),
}));

vi.mock('@/lib/merchant-agent/auth-context', () => ({
  resolveMerchantAgentAuthContext: resolveAuthMock,
}));

vi.mock('@/lib/merchant-agent/order-helpers', () => ({
  createMerchantAgentManualOrder: createOrderMock,
}));

import { POST } from './route';

const IDEM_KEY = '44444444-4444-4444-8444-444444444444';
const MOCK_CTX = {
  merchantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  userId: '11111111-1111-4111-8111-111111111111',
};

describe('POST /api/merchant/agent/actions/create-order', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveAuthMock.mockResolvedValue({ ok: true, context: MOCK_CTX });
  });

  it('passes through auth/pilot failures without invoking order creation', async () => {
    resolveAuthMock.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    const req = new NextRequest(
      'http://localhost/api/merchant/agent/actions/create-order',
      { method: 'POST', body: '{}' }
    );
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(createOrderMock).not.toHaveBeenCalled();
  });

  it('returns 400 on malformed JSON and invalid payload schemas', async () => {
    const badJsonRes = await POST(
      new NextRequest(
        'http://localhost/api/merchant/agent/actions/create-order',
        { method: 'POST', body: '{not-json' }
      )
    );
    expect(badJsonRes.status).toBe(400);

    const invalidPayloadRes = await POST(
      new NextRequest(
        'http://localhost/api/merchant/agent/actions/create-order',
        {
          method: 'POST',
          body: JSON.stringify({
            idempotencyKey: IDEM_KEY,
            customerName: 'Ada',
            items: [],
          }),
        }
      )
    );
    expect(invalidPayloadRes.status).toBe(400);
    expect(createOrderMock).not.toHaveBeenCalled();
  });

  it('returns 201 for created orders, 200 for idempotent replays, and maps permission errors', async () => {
    const validBody = JSON.stringify({
      idempotencyKey: IDEM_KEY,
      customerName: 'Ada Obi',
      paymentStatus: 'unpaid',
      items: [{ name: 'Charger', quantity: 2, price: 15000 }],
    });

    createOrderMock.mockResolvedValueOnce({
      ok: true,
      data: { outcome: 'created', orderId: 'ord-1', orderNumber: 'ORD-100' },
    });
    const createdRes = await POST(
      new NextRequest(
        'http://localhost/api/merchant/agent/actions/create-order',
        { method: 'POST', body: validBody }
      )
    );
    expect(createdRes.status).toBe(201);

    createOrderMock.mockResolvedValueOnce({
      ok: true,
      data: { outcome: 'replayed', orderId: 'ord-1', orderNumber: 'ORD-100' },
    });
    const replayRes = await POST(
      new NextRequest(
        'http://localhost/api/merchant/agent/actions/create-order',
        { method: 'POST', body: validBody }
      )
    );
    expect(replayRes.status).toBe(200);

    createOrderMock.mockResolvedValueOnce({
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      error: 'Missing orders:create permission',
    });
    const forbiddenRes = await POST(
      new NextRequest(
        'http://localhost/api/merchant/agent/actions/create-order',
        { method: 'POST', body: validBody }
      )
    );
    expect(forbiddenRes.status).toBe(403);
  });
});

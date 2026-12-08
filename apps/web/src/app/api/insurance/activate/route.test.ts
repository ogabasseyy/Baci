// @vitest-environment node

import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockAuthenticateApiRequest = vi.fn();
const mockCheckCsrfProtection = vi.fn();
const mockActivateOrderInsurance = vi.fn();

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) =>
    mockAuthenticateApiRequest(...args),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mockCheckCsrfProtection(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('@/services/insurance-activation', () => {
  class MockInsuranceActivationError extends Error {
    status: number;
    code: string;
    constructor(message: string, status = 400, code = 'ACTIVATION_ERROR') {
      super(message);
      this.name = 'InsuranceActivationError';
      this.status = status;
      this.code = code;
    }
  }
  return {
    InsuranceActivationError: MockInsuranceActivationError,
    activateOrderInsuranceForCustomer: (...args: unknown[]) =>
      mockActivateOrderInsurance(...args),
  };
});

import { POST } from './route';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';

describe('POST /api/insurance/activate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthenticateApiRequest.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: { rpc: vi.fn() },
      error: null,
    });
    mockCheckCsrfProtection.mockResolvedValue({ valid: true });
    mockActivateOrderInsurance.mockResolvedValue({
      policyId: 'pol-1',
      status: 'active',
      policyNumber: 'MCA-123',
      inspectionLink: 'https://inspect.mycover.ai/1',
      claimLink: 'https://claim.mycover.ai/1',
      alreadyExisted: false,
    });
  });

  it('rejects unauthenticated requests with 401', async () => {
    mockAuthenticateApiRequest.mockResolvedValue({
      user: null,
      supabase: null,
      error: 'Unauthorized',
    });

    const req = new Request('http://localhost/api/insurance/activate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    }) as unknown as NextRequest;

    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it('rejects requests without a devicePhoto upload with 400 PHOTO_REQUIRED', async () => {
    const jsonReq = new Request('http://localhost/api/insurance/activate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        orderId: ORDER_ID,
        orderItemId: ITEM_ID,
        gender: 'Male',
        dateOfBirth: '1994-03-15',
        imei: '356938035643809',
      }),
    }) as unknown as NextRequest;

    const jsonRes = await POST(jsonReq);
    const jsonBody = await jsonRes.json();

    expect(jsonRes.status).toBe(400);
    expect(jsonBody.code).toBe('PHOTO_REQUIRED');

    const form = new FormData();
    form.set('orderId', ORDER_ID);
    form.set('orderItemId', ITEM_ID);
    form.set('gender', 'Male');
    form.set('dateOfBirth', '1994-03-15');
    form.set('imei', '356938035643809');

    const formReq = new Request('http://localhost/api/insurance/activate', {
      method: 'POST',
      body: form,
    }) as unknown as NextRequest;

    const formRes = await POST(formReq);
    const formBody = await formRes.json();

    expect(formRes.status).toBe(400);
    expect(formBody.code).toBe('PHOTO_REQUIRED');
    expect(mockActivateOrderInsurance).not.toHaveBeenCalled();
  });

  it('validates multipart/form-data JPEG photo upload and forwards uploadedPhoto blob', async () => {
    const form = new FormData();
    form.set('orderId', ORDER_ID);
    form.set('orderItemId', ITEM_ID);
    form.set('gender', 'Female');
    form.set('dateOfBirth', '1996-08-12');
    form.set(
      'devicePhoto',
      new File(
        [
          new Uint8Array([
            0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00,
            0x01,
          ]),
        ],
        'device.jpg',
        { type: 'image/jpeg' }
      )
    );

    const req = new Request('http://localhost/api/insurance/activate', {
      method: 'POST',
      body: form,
    }) as unknown as NextRequest;

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockActivateOrderInsurance).toHaveBeenCalledWith(
      expect.objectContaining({
        uploadedPhoto: expect.objectContaining({
          filename: 'device.jpg',
        }),
      })
    );
  });

  it('rejects non-image uploads disguised with fake extension', async () => {
    const form = new FormData();
    form.set('orderId', ORDER_ID);
    form.set('orderItemId', ITEM_ID);
    form.set('gender', 'Female');
    form.set('dateOfBirth', '1996-08-12');
    form.set(
      'devicePhoto',
      new File(
        [new TextEncoder().encode('<script>alert(1)</script>')],
        'bad.jpg',
        {
          type: 'image/jpeg',
        }
      )
    );

    const req = new Request('http://localhost/api/insurance/activate', {
      method: 'POST',
      body: form,
    }) as unknown as NextRequest;

    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(mockActivateOrderInsurance).not.toHaveBeenCalled();
  });
});

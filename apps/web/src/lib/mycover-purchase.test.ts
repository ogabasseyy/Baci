// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeMyCoverPrice,
  initiateMyCoverGadgetPurchase,
  purchaseMyCoverGadgetInsurance,
  renewMyCoverPolicy,
  uploadMyCoverFile,
} from './mycover-purchase';
import { MyCoverError } from './mycover-types';

const baseParams = {
  product_id: 'prod_1',
  first_name: 'Ada',
  last_name: 'Lovelace',
  email: 'ada@example.com',
  phone_number: '2348012345678',
  gender: 'Female' as const,
  date_of_birth: '1990-01-01',
  address: '1 Lagos Road',
  device_type: 'Others' as const,
  device_make: 'HP',
  device_model: 'Spectre',
  device_color: 'Black',
  serial_number: 'SN-1',
  imei: '  12345  ',
  device_purchase_date: '2026-01-01',
  image_url: 'up_1',
  value: 500_000,
  reference_id: 'should-be-omitted',
};

describe('mycover-purchase', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('strips reference_id from body, normalizes make/type, and sends x-idempotency-key header', async () => {
    const request = vi.fn().mockResolvedValueOnce({
      data: { request_id: 'req-1', reference_id: 'mc-ref-1' },
    });

    await initiateMyCoverGadgetPurchase(request, baseParams, 'idem-key-1');

    const [endpoint, init] = request.mock.calls[0] as [string, RequestInit];
    expect(endpoint).toBe('/products/buy/initiate');
    expect(init.headers).toEqual({ 'x-idempotency-key': 'idem-key-1' });
    const parsed = JSON.parse(init.body as string);
    expect(parsed.reference_id).toBeUndefined();
    expect(parsed.device_make).toBe('HP Inc');
    expect(parsed.device_type).toBe('Phone');
    expect(parsed.imei).toBe('12345');
  });

  it('preserves pending 202 error when getRequestStatus throws after initiation', async () => {
    const request = vi.fn().mockResolvedValueOnce({
      data: {
        request_id: 'req-2',
        reference_id: 'mc-ref-2',
        status: 'processing',
      },
    });
    const getStatus = vi.fn().mockRejectedValueOnce(new Error('timeout'));

    await expect(
      purchaseMyCoverGadgetInsurance(request, getStatus, baseParams, {
        pollAttempts: 1,
        pollIntervalMs: 0,
      })
    ).rejects.toMatchObject({
      name: 'MyCoverError',
      status: 202,
      details: expect.objectContaining({
        pending: true,
        requestId: 'req-2',
        referenceId: 'mc-ref-2',
        pollError: 'timeout',
      }),
    });
  });

  it('throws MyCoverError on failed upload HTTP response', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 422,
      json: async () => ({ responseText: 'Unsupported file' }),
    } as Response);

    await expect(
      uploadMyCoverFile('sk_test', new Blob(['x']), 'photo.png')
    ).rejects.toBeInstanceOf(MyCoverError);
  });

  it('calls compute-price and renew endpoints with optional idempotency key', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({ data: { amount: 30_000 } })
      .mockResolvedValueOnce({
        data: { policy: { id: 'pol-mc-1', is_active: true } },
      });

    const quote = await computeMyCoverPrice(request, {
      product_id: 'prod_1',
      policy_id: 'pol-mc-1',
      value: 800_000,
    });
    expect(quote).toEqual({ amount: 30_000 });
    expect(request).toHaveBeenNthCalledWith(
      1,
      '/products/compute-price',
      expect.objectContaining({ method: 'POST' })
    );

    const renewed = await renewMyCoverPolicy(
      request,
      'pol-mc-1',
      { policy_number: 'MCA-1', product_id: 'prod_1' },
      'renew-key-1'
    );
    expect(renewed).toMatchObject({
      policy: { id: 'pol-mc-1', is_active: true },
    });
    expect(request).toHaveBeenNthCalledWith(
      2,
      '/products/renew/pol-mc-1',
      expect.objectContaining({
        method: 'POST',
        headers: { 'x-idempotency-key': 'renew-key-1' },
      })
    );
  });
});

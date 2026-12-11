import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('verifyTransaction', () => {
  beforeEach(() => {
    vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_test_123');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('forwards verification abort to a pending Paystack fetch', async () => {
    const { verifyTransaction } = await import(
      '@/lib/verify-paystack-transaction'
    );
    const controller = new AbortController();
    const pendingFetch = vi.fn(
      (_url: string, options: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          options.signal?.addEventListener(
            'abort',
            () => reject(options.signal?.reason),
            { once: true }
          );
        })
    );
    vi.stubGlobal('fetch', pendingFetch);

    const resultPromise = verifyTransaction('BAC-OLD', controller.signal);
    controller.abort(new Error('deadline exceeded'));
    const result = await resultPromise;

    expect(pendingFetch).toHaveBeenCalledWith(
      expect.stringContaining('/transaction/verify/BAC-OLD'),
      expect.objectContaining({ signal: controller.signal })
    );
    expect(result).toMatchObject({ success: false, code: 'NETWORK_ERROR' });
  });

  it('accepts references with dots and equals signs', async () => {
    const { verifyTransaction } = await import(
      '@/lib/verify-paystack-transaction'
    );
    const failingFetch = vi.fn().mockRejectedValue(new Error('socket closed'));
    vi.stubGlobal('fetch', failingFetch);

    const result = await verifyTransaction('PSK.1=x');

    expect(failingFetch).toHaveBeenCalledWith(
      expect.stringContaining('/transaction/verify/PSK.1%3Dx'),
      expect.anything()
    );
    expect(result).toMatchObject({ success: false, code: 'NETWORK_ERROR' });
  });

  it('rejects references outside the shared alphabet', async () => {
    const { verifyTransaction } = await import(
      '@/lib/verify-paystack-transaction'
    );
    const neverFetch = vi.fn();
    vi.stubGlobal('fetch', neverFetch);

    const result = await verifyTransaction('bad reference!');

    expect(neverFetch).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      success: false,
      code: 'VALIDATION_ERROR',
    });
  });

  it('keeps numeric ids by default', async () => {
    const { verifyTransaction } = await import(
      '@/lib/verify-paystack-transaction'
    );
    const raw = JSON.stringify({
      data: {
        amount: 10000,
        channel: 'card',
        created_at: '2026-08-05T08:29:00Z',
        currency: 'NGN',
        customer: {
          customer_code: 'CUS-1',
          email: 'customer@example.com',
          first_name: null,
          id: 7,
          last_name: null,
          phone: null,
        },
        fees: 100,
        fees_split: null,
        id: 555,
        metadata: null,
        paid_at: '2026-08-05T08:30:00Z',
        reference: 'PSK-1',
        status: 'success',
      },
      message: 'ok',
      status: true,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => JSON.parse(raw),
        text: async () => raw,
      })
    );

    const result = await verifyTransaction('PSK-1');

    expect(result).toMatchObject({ success: true });
    if (result.success) expect(result.data.id).toBe(555);
  });

  it('returns decimal-text ids with textIds without numeric rounding', async () => {
    const { verifyTransaction } = await import(
      '@/lib/verify-paystack-transaction'
    );
    const big = '9007199254740993';
    const raw =
      `{"status":true,"message":"ok","data":{"id":${big},` +
      `"reference":"PSK-1","amount":10000,"currency":"NGN",` +
      `"channel":"card","status":"success","paid_at":null,` +
      `"created_at":"2026-08-05T08:29:00Z",` +
      `"customer":{"id":7,"email":"c@example.com",` +
      `"customer_code":"CUS-1","first_name":null,` +
      `"last_name":null,"phone":null},` +
      `"metadata":null,"fees":100,"fees_split":null}}`;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => JSON.parse(raw),
        text: async () => raw,
      })
    );

    const result = await verifyTransaction('PSK-1', undefined, {
      textIds: true,
    });

    expect(result).toMatchObject({ success: true });
    if (result.success) expect(result.data.id).toBe(big);
  });

  it('rejects malformed transaction identity in textIds mode', async () => {
    const { verifyTransaction } = await import(
      '@/lib/verify-paystack-transaction'
    );
    const raw = JSON.stringify({
      data: {
        id: 'not-a-number',
        reference: 'PSK-1',
        currency: 'NGN',
        status: 'success',
      },
      status: true,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () => raw,
      })
    );

    await expect(
      verifyTransaction('PSK-1', undefined, { textIds: true })
    ).resolves.toMatchObject({
      success: false,
      code: 'INVALID_VERIFICATION_RESPONSE',
    });
  });

  it('preserves terminal status and merchant evidence without capture metadata', async () => {
    const { verifyTransaction } = await import(
      '@/lib/verify-paystack-transaction'
    );
    const data = {
      id: '9007199254740993',
      reference: 'PSK-1',
      currency: 'NGN',
      status: 'reversed',
      domain: 'test',
      customer: { email: 'customer@example.com' },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () => JSON.stringify({ status: true, data }),
      })
    );

    await expect(
      verifyTransaction('PSK-1', undefined, { textIds: true })
    ).resolves.toEqual({ success: true, data });
  });

  it('normalizes stringified minor amounts once at the boundary and preserves subaccount and fees_split keys', async () => {
    const { verifyTransaction } = await import(
      '@/lib/verify-paystack-transaction'
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: true,
          message: 'Verification successful',
          data: {
            id: '456789',
            domain: 'live',
            status: 'success',
            reference: 'BAC-DSZWX09QSUY3',
            amount: '28880478',
            requested_amount: '28680478',
            currency: 'NGN',
            channel: 'bank_transfer',
            paid_at: '2026-12-07T10:00:00.000Z',
            created_at: '2026-12-07T09:59:00.000Z',
            customer: {
              id: '789',
              email: 'buyer@example.com',
              customer_code: 'CUS_789',
            },
            metadata: null,
            fees: '200000',
            fees_split: {
              paystack: '200000',
              integration: '0',
              subaccount: '28680478',
              params: { bearer: 'account' },
            },
            subaccount: { subaccount_code: 'ACCT_sub' },
            integration: 99,
          },
        }),
      })
    );

    const result = await verifyTransaction('BAC-DSZWX09QSUY3');
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.id).toBe(456789);
      expect(result.data.amount).toBe(28880478);
      expect(result.data.requested_amount).toBe(28680478);
      expect(result.data.fees).toBe(200000);
      expect(result.data).toMatchObject({
        domain: 'live',
        integration: 99,
        subaccount: { subaccount_code: 'ACCT_sub' },
        fees_split: {
          paystack: 200000,
          integration: 0,
          subaccount: 28680478,
          params: { bearer: 'account' },
        },
      });
    }
  });

  it('normalizes valid money fields even when unrelated metadata fails schema validation', async () => {
    const { verifyTransaction } = await import(
      '@/lib/verify-paystack-transaction'
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: true,
          message: 'Verification successful',
          data: {
            id: 456789,
            status: 'success',
            reference: 'BAC-EMPTYMETA',
            amount: '28880478',
            requested_amount: '28680478',
            currency: 'NGN',
            channel: 'bank_transfer',
            paid_at: '2026-12-07T10:00:00.000Z',
            created_at: '2026-12-07T09:59:00.000Z',
            customer: {
              id: 789,
              email: 'buyer@example.com',
              customer_code: 'CUS_789',
            },
            metadata: '',
            fees: '200000',
            fees_split: {
              paystack: '200000',
              integration: '0',
              subaccount: '28680478',
            },
          },
        }),
      })
    );

    const result = await verifyTransaction('BAC-EMPTYMETA');
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.amount).toBe(28880478);
      expect(result.data.requested_amount).toBe(28680478);
      expect(result.data.fees).toBe(200000);
      expect(result.data.fees_split).toEqual({
        paystack: 200000,
        integration: 0,
        subaccount: 28680478,
      });
    }
  });

  it('does not coerce invalid non-integer string money amounts when metadata fails validation', async () => {
    const { verifyTransaction } = await import(
      '@/lib/verify-paystack-transaction'
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: true,
          message: 'Verification successful',
          data: {
            id: 456789,
            status: 'success',
            reference: 'BAC-BADMONEY',
            amount: '288804.78',
            currency: 'NGN',
            channel: 'card',
            paid_at: null,
            created_at: '2026-12-07T09:59:00.000Z',
            customer: {
              id: 789,
              email: 'buyer@example.com',
              customer_code: 'CUS_789',
            },
            metadata: '',
            fees: '100.5',
          },
        }),
      })
    );

    const result = await verifyTransaction('BAC-BADMONEY');
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.amount).toBe('288804.78');
      expect(result.data.fees).toBe('100.5');
    }
  });
});

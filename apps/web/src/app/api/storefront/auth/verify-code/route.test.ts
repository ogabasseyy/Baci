import { describe, expect, it } from 'vitest';
import {
  makeRequest,
  mockCheckStorefrontOtpVerifyLockout,
  mockLoggerError,
  mockLoggerWarn,
  mockRecordStorefrontOtpVerifyFailure,
  mockResolveStorefrontAuthMerchant,
  mockVerifyOtp,
  POST,
  setupVerification,
} from './verification-test-support';

describe('POST /api/storefront/auth/verify-code', () => {
  setupVerification();

  it('returns 404 when the storefront merchant resolver misses', async () => {
    mockResolveStorefrontAuthMerchant.mockResolvedValue(null);

    const response = await POST(
      makeRequest({
        email: 'customer@example.com',
        token: '123456',
        merchantSlug: 'missing-store',
      })
    );
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body).toEqual({ error: 'Store not found' });
    expect(mockVerifyOtp).not.toHaveBeenCalled();
  });

  it('returns 429 before verifying when the identifier is locked out', async () => {
    mockCheckStorefrontOtpVerifyLockout.mockResolvedValueOnce({
      locked: true,
      limit: 10,
      remaining: 0,
      resetTime: Date.now() + 86_400_000,
    });

    const response = await POST(
      makeRequest({
        email: 'customer@example.com',
        token: '123456',
        merchantSlug: 'ogabassey',
      })
    );
    const body = await response.json();

    expect(response.status).toBe(429);
    expect(body).toEqual({
      error:
        'Too many failed verification attempts. Please request a new code later.',
    });
    expect(mockVerifyOtp).not.toHaveBeenCalled();
  });

  it('returns 500 when the storefront merchant resolver fails', async () => {
    mockResolveStorefrontAuthMerchant.mockRejectedValue(
      new Error('RPC unavailable')
    );

    const response = await POST(
      makeRequest({
        email: 'customer@example.com',
        token: '123456',
        merchantSlug: 'ogabassey',
      })
    );
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({ error: 'Internal server error' });
    expect(mockVerifyOtp).not.toHaveBeenCalled();
  });

  it('logs expired customer OTP attempts as warnings while returning the existing 400 response', async () => {
    mockVerifyOtp.mockResolvedValue({
      data: { user: null },
      error: { message: 'Token has expired or is invalid' },
    });

    const response = await POST(
      makeRequest({
        email: 'customer@example.com',
        token: '123456',
        merchantSlug: 'ogabassey',
      })
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({
      error: 'Verification code has expired. Please request a new one.',
    });
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'OTP verification error',
        email: 'cus***@example.com',
      })
    );
    expect(mockRecordStorefrontOtpVerifyFailure).toHaveBeenCalledWith({
      email: 'customer@example.com',
      merchantId: 'merchant-1',
    });
    expect(mockLoggerError).not.toHaveBeenCalled();
  });

  it('keeps unexpected OTP verification failures at error level', async () => {
    mockVerifyOtp.mockResolvedValue({
      data: { user: null },
      error: { message: 'Supabase auth service unavailable' },
    });

    const response = await POST(
      makeRequest({
        email: 'customer@example.com',
        token: '123456',
        merchantSlug: 'ogabassey',
      })
    );

    expect(response.status).toBe(400);
    expect(mockRecordStorefrontOtpVerifyFailure).toHaveBeenCalledWith({
      email: 'customer@example.com',
      merchantId: 'merchant-1',
    });
    expect(mockLoggerError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'OTP verification error',
        email: 'cus***@example.com',
      })
    );
    expect(mockLoggerWarn).not.toHaveBeenCalled();
  });
});

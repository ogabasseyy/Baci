import { describe, expect, it } from 'vitest';
import {
  makeRequest,
  mockFrom,
  mockResetStorefrontOtpVerifyFailures,
  mockRpc,
  mockVerifyOtp,
  POST,
  setupVerification,
} from './verification-test-support';

describe('POST /api/storefront/auth/verify-code', () => {
  setupVerification();

  it('returns a web session without refresh token after successful verification', async () => {
    mockVerifyOtp.mockResolvedValue({
      data: {
        session: {
          access_token: 'access-token',
          expires_at: 1_900_000_000,
          expires_in: 3600,
          refresh_token: 'refresh-token',
          token_type: 'bearer',
        },
        user: {
          id: 'user-1',
          email: 'customer@example.com',
          user_metadata: { role: 'customer' },
        },
      },
      error: null,
    });

    const response = await POST(
      makeRequest({
        email: 'customer@example.com',
        token: '123456',
        merchantSlug: 'ogabassey',
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mockResetStorefrontOtpVerifyFailures).toHaveBeenCalledWith({
      email: 'customer@example.com',
      merchantId: 'merchant-1',
    });
    expect(body.session).toEqual({
      access_token: 'access-token',
      expires_at: 1_900_000_000,
    });
  });

  it('skips only the unused profile read for session-only native requests', async () => {
    mockVerifyOtp.mockResolvedValue({
      data: {
        session: {
          access_token: 'access-token',
          expires_at: 1_900_000_000,
          expires_in: 3600,
          refresh_token: 'refresh-token',
          token_type: 'bearer',
        },
        user: {
          id: 'user-1',
          email: 'customer@example.com',
          user_metadata: { role: 'customer' },
        },
      },
      error: null,
    });

    const response = await POST(
      makeRequest({
        audience: 'native',
        sessionOnly: true,
        email: 'customer@example.com',
        token: '123456',
        merchantSlug: 'ogabassey',
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith(
      'upsert_customer_on_auth',
      expect.anything()
    );
    expect(mockFrom).not.toHaveBeenCalled();
    expect(body).not.toHaveProperty('customer');
    expect(body.session).toEqual({
      access_token: 'access-token',
      refresh_token: 'refresh-token',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: 1_900_000_000,
    });
  });

  it('returns the full session only for native verification handoff', async () => {
    mockVerifyOtp.mockResolvedValue({
      data: {
        session: {
          access_token: 'access-token',
          expires_at: 1_900_000_000,
          expires_in: 3600,
          refresh_token: 'refresh-token',
          token_type: 'bearer',
        },
        user: {
          id: 'user-1',
          email: 'customer@example.com',
          user_metadata: { role: 'customer' },
        },
      },
      error: null,
    });

    const response = await POST(
      makeRequest({
        audience: 'native',
        email: 'customer@example.com',
        token: '123456',
        merchantSlug: 'ogabassey',
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.session).toEqual({
      access_token: 'access-token',
      refresh_token: 'refresh-token',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: 1_900_000_000,
    });
  });

  it('returns 500 for native verification when Supabase omits refresh token', async () => {
    mockVerifyOtp.mockResolvedValue({
      data: {
        session: {
          access_token: 'access-token',
          expires_at: 1_900_000_000,
          expires_in: 3600,
          token_type: 'bearer',
        },
        user: {
          id: 'user-1',
          email: 'customer@example.com',
          user_metadata: { role: 'customer' },
        },
      },
      error: null,
    });

    const response = await POST(
      makeRequest({
        audience: 'native',
        email: 'customer@example.com',
        token: '123456',
        merchantSlug: 'ogabassey',
      })
    );
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({
      error: 'Authentication failed. Please try again.',
    });
  });

  it('ignores a spoofed audience=native from a browser origin and returns a web session', async () => {
    mockVerifyOtp.mockResolvedValue({
      data: {
        session: {
          access_token: 'access-token',
          expires_at: 1_900_000_000,
          expires_in: 3600,
          refresh_token: 'refresh-token',
          token_type: 'bearer',
        },
        user: {
          id: 'user-1',
          email: 'customer@example.com',
          user_metadata: { role: 'customer' },
        },
      },
      error: null,
    });

    const request = new Request(
      'https://example.com/api/storefront/auth/verify-code',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          origin: 'https://ogabassey.usebaci.com',
        },
        body: JSON.stringify({
          audience: 'native',
          sessionOnly: true,
          email: 'customer@example.com',
          token: '123456',
          merchantSlug: 'ogabassey',
        }),
      }
    );
    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.session).toEqual({
      access_token: 'access-token',
      expires_at: 1_900_000_000,
    });
    expect(body.customer.saved_addresses).toEqual([]);
    expect(body.session.refresh_token).toBeUndefined();
    const setCookieHeader = response.headers.get('set-cookie');
    expect(setCookieHeader).toContain('baci_customer_session_hint=1');
    expect(setCookieHeader).toContain('Path=/');
    expect(setCookieHeader).toContain('Max-Age=2592000');
    expect(setCookieHeader).toContain('SameSite=lax');
    expect(setCookieHeader).toContain('Secure');
  });

  it('does not set baci_customer_session_hint cookie for native audience', async () => {
    mockVerifyOtp.mockResolvedValue({
      data: {
        session: {
          access_token: 'access-token',
          expires_at: 1_900_000_000,
          expires_in: 3600,
          refresh_token: 'refresh-token',
          token_type: 'bearer',
        },
        user: {
          id: 'user-1',
          email: 'customer@example.com',
          user_metadata: { role: 'customer' },
        },
      },
      error: null,
    });

    const response = await POST(
      makeRequest({
        audience: 'native',
        email: 'customer@example.com',
        token: '123456',
        merchantSlug: 'ogabassey',
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBeNull();
  });
});

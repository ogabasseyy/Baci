import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  authenticateApiRequestMock,
  getBearerTokenMock,
  checkCsrfMock,
  getMerchantForApiRequestMock,
  isPilotAllowedMock,
  getRpcSecretMock,
  checkRateLimitMock,
} = vi.hoisted(() => ({
  authenticateApiRequestMock: vi.fn(),
  getBearerTokenMock: vi.fn(),
  checkCsrfMock: vi.fn(),
  getMerchantForApiRequestMock: vi.fn(),
  isPilotAllowedMock: vi.fn(),
  getRpcSecretMock: vi.fn(),
  checkRateLimitMock: vi.fn(),
}));

vi.mock('./env-config', () => ({
  isMerchantAgentPilotMerchantAllowed: isPilotAllowedMock,
  getMerchantAgentRpcSecret: getRpcSecretMock,
}));

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: authenticateApiRequestMock,
  getBearerTokenFromRequest: getBearerTokenMock,
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: checkCsrfMock,
}));

vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: getMerchantForApiRequestMock,
  toUserAccess: () => ({
    merchantId: 'm-1',
    role: 'owner',
    isOwner: true,
    isStaff: false,
    permissions: { full_access: { all: true } },
  }),
}));

vi.mock('@/lib/rate-limit', () => ({
  checkMerchantAgentRateLimit: checkRateLimitMock,
}));

import { resolveMerchantAgentAuthContext } from './auth-context';

describe('resolveMerchantAgentAuthContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getBearerTokenMock.mockReturnValue('token-123');
    checkCsrfMock.mockResolvedValue({ valid: true });
    isPilotAllowedMock.mockReturnValue(true);
    getRpcSecretMock.mockReturnValue('a-very-secure-32-character-secret-key!');
    checkRateLimitMock.mockResolvedValue({ allowed: true });
  });

  it('returns 401 when request is unauthenticated', async () => {
    authenticateApiRequestMock.mockResolvedValue({
      error: 'No session',
      user: null,
    });
    const req = new NextRequest('http://localhost/api/merchant/agent', {
      method: 'POST',
    });

    const res = await resolveMerchantAgentAuthContext(req);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.response.status).toBe(401);
  });

  it('returns 404 when merchant is outside the pilot allowlist', async () => {
    authenticateApiRequestMock.mockResolvedValue({
      user: { id: 'u-1' },
      supabase: {},
    });
    getMerchantForApiRequestMock.mockResolvedValue({ merchantId: 'm-outside' });
    isPilotAllowedMock.mockReturnValue(false);
    const req = new NextRequest('http://localhost/api/merchant/agent', {
      method: 'POST',
    });

    const res = await resolveMerchantAgentAuthContext(req);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.response.status).toBe(404);
  });

  it('returns 429 when merchant-agent rate limit is exceeded', async () => {
    authenticateApiRequestMock.mockResolvedValue({
      user: { id: 'u-1' },
      supabase: {},
    });
    getMerchantForApiRequestMock.mockResolvedValue({ merchantId: 'm-1' });
    checkRateLimitMock.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 30,
    });
    const req = new NextRequest('http://localhost/api/merchant/agent', {
      method: 'POST',
    });

    const res = await resolveMerchantAgentAuthContext(req);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.response.status).toBe(429);
  });

  it('returns 403 when cookie-backed POST fails CSRF check', async () => {
    getBearerTokenMock.mockReturnValue(null);
    checkCsrfMock.mockResolvedValue({ valid: false });
    const req = new NextRequest('http://localhost/api/merchant/agent', {
      method: 'POST',
    });

    const res = await resolveMerchantAgentAuthContext(req);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.response.status).toBe(403);
  });
});

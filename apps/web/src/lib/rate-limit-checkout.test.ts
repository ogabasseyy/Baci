import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getApiSecurityContext,
  runApiSecurityStage,
} from './proxy/api-security';
import { __resetRateLimitStoreForTesting } from './rate-limit';

vi.mock('./redis', () => ({ getRedis: () => null }));

function request(path: string, index: number, ip = '192.0.2.1') {
  const method =
    path === '/api/events' ||
    path.endsWith('/quotes') ||
    path.endsWith('/eligibility')
      ? 'POST'
      : 'GET';
  const req = new NextRequest(`https://usebaci.com${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      origin: 'https://usebaci.com',
      'x-real-ip': ip,
      'x-baci-client-credential': `33333333-3333-4333-8333-${String(index).padStart(12, '0')}`,
    },
  });
  return runApiSecurityStage(
    req,
    getApiSecurityContext(path, 'usebaci.com', method)
  );
}

describe('checkout traffic through API middleware', () => {
  beforeEach(() => {
    __resetRateLimitStoreForTesting();
    vi.stubEnv('VERCEL', '1');
  });
  afterEach(() => {
    __resetRateLimitStoreForTesting();
    vi.unstubAllEnvs();
  });

  it('keeps unrelated background traffic out of delivery quotas and still limits each route', async () => {
    // The previous shared default refused even the first courier quote after
    // analytics, availability and location requests used up the allowance.
    const paths = [
      '/api/events',
      '/api/payments/oxygen/storefront-availability',
      '/api/payments/redvault/availability',
      '/api/shipping/locations',
      '/api/shipping/quotes',
      '/api/storefront/pay-on-delivery/eligibility',
    ];
    for (let i = 0; i < 50; i++) {
      const responses = await Promise.all(
        paths.map((path) => request(path, i))
      );
      expect(responses).toEqual(paths.map(() => null));
    }
    for (const path of paths) {
      const limited = await request(path, 51);
      expect(limited?.status).toBe(429);
      expect(limited?.headers.get('RateLimit-Limit')).toBe('50');
      expect(await request(path, 52, '192.0.2.2')).toBeNull();
    }
    expect(await request('/api/storefront/auth/session', 53)).toBeNull();
    expect(await request('/api/other', 54)).toBeNull();
  });
});

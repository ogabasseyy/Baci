import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateCSP } from './csp';

function directive(policy: string, name: string): string[] {
  return (
    policy
      .split('; ')
      .find((part) => part.startsWith(`${name} `))
      ?.split(' ')
      .slice(1) ?? []
  );
}

describe('proxy CSP — merchant inbox realtime Worker origin', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('allows the validated wss:// Worker origin only in admin connect-src', () => {
    vi.stubEnv(
      'MERCHANT_INBOX_REALTIME_URL',
      'https://baci-merchant-inbox-realtime.ogabassey-ai.workers.dev'
    );

    const adminConnect = directive(generateCSP('admin', false), 'connect-src');
    expect(adminConnect).toContain(
      'wss://baci-merchant-inbox-realtime.ogabassey-ai.workers.dev'
    );

    for (const routeType of ['auth', 'storefront', 'api'] as const) {
      expect(generateCSP(routeType, false)).not.toContain(
        'baci-merchant-inbox-realtime.ogabassey-ai.workers.dev'
      );
    }
  });

  it('rejects malformed, path-bearing, or non-HTTPS origins in production', () => {
    for (const bad of [
      'http://inbox-rt.usebaci.com',
      'https://inbox-rt.usebaci.com/ws',
      'javascript:alert(1)',
      'not a url',
    ]) {
      vi.stubEnv('MERCHANT_INBOX_REALTIME_URL', bad);
      const adminConnect = directive(
        generateCSP('admin', false),
        'connect-src'
      );
      expect(
        adminConnect.some((source) => source.includes('inbox-rt.usebaci.com'))
      ).toBe(false);
    }
  });

  it('allows local loopback WebSocket origin only in local development', () => {
    const expectedLocalOrigin = `${'ws'}://localhost:8787`;
    vi.stubEnv('MERCHANT_INBOX_REALTIME_URL', 'http://localhost:8787');
    expect(directive(generateCSP('admin', true), 'connect-src')).toContain(
      expectedLocalOrigin
    );
    expect(directive(generateCSP('admin', false), 'connect-src')).not.toContain(
      expectedLocalOrigin
    );
  });
});

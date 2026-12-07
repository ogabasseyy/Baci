import { describe, expect, it } from 'vitest';
import {
  applyGovernedOriginResponseHeaders,
  applyGovernedWorkerResponseHeaders,
  buildEdgeStorefrontCsp,
} from './csp-policy';

describe('csp-policy and unconditional header sanitization', () => {
  it('allows vetted pixel origins while dropping unvetted or path-bearing origins fail-closed', () => {
    const csp = buildEdgeStorefrontCsp({
      merchantSlug: 'ogabassey',
      platformRootDomain: 'usebaci.com',
      isolatedStoreDomain: 'mybaci.store',
      requestOrigin: 'https://ogabassey.com',
      cspAllowlist: {
        scriptOrigins: [
          'https://www.googletagmanager.com',
          'https://evil.example.com',
          'https://www.googletagmanager.com/gtag/js',
        ],
        connectOrigins: ['https://www.google-analytics.com'],
        imgOrigins: ['https://images.unsplash.com'],
      },
    });
    expect(csp).toContain("script-src 'self' https://www.googletagmanager.com");
    expect(csp).toContain("connect-src 'self' https://api.usebaci.com");
    expect(csp).not.toContain('evil.example.com');
    expect(csp).not.toContain('/gtag/js');
    expect(csp).toContain("worker-src 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain('frame-ancestors https://usebaci.com');
    expect(csp).toContain("form-action 'none'");
  });

  it('unconditionally overwrites CSP and strips Set-Cookie and Service-Worker-Allowed on 2xx/4xx/5xx', () => {
    for (const status of [200, 404, 500]) {
      const workerRes = new Response('body', {
        status,
        headers: {
          'content-security-policy': "default-src * 'unsafe-eval'",
          'set-cookie': 'evil=1; Path=/',
          'service-worker-allowed': '/',
        },
      });
      const sanitized = applyGovernedWorkerResponseHeaders(workerRes, {
        cspHeader: "default-src 'none'",
        isPreview: true,
      });
      expect(sanitized.status).toBe(status);
      expect(sanitized.headers.get('content-security-policy')).toBe(
        "default-src 'none'"
      );
      expect(sanitized.headers.get('set-cookie')).toBeNull();
      expect(sanitized.headers.get('service-worker-allowed')).toBeNull();
      expect(sanitized.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(sanitized.headers.get('cache-control')).toBe('private, no-store');
    }

    // Preserves trusted Next.js HTML document CSP (including script nonces) while enforcing worker-src 'none' and stripping Set-Cookie
    const nextHtmlRes = new Response(
      '<!doctype html><script nonce="n1">1</script>',
      {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy':
            "default-src 'self'; script-src 'self' 'nonce-n1'; object-src 'none'",
          'set-cookie': 'leak=1',
        },
      }
    );
    const proxiedHtml = applyGovernedOriginResponseHeaders(nextHtmlRes, {
      cspHeader: "default-src 'none'; script-src 'self'",
      isPreview: false,
    });
    expect(proxiedHtml.headers.get('set-cookie')).toBeNull();
    expect(proxiedHtml.headers.get('content-security-policy')).toBe(
      "default-src 'self'; script-src 'self' 'nonce-n1'; object-src 'none'; worker-src 'none'"
    );
  });
});

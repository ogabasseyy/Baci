import { describe, expect, it } from 'vitest';
import {
  applyGovernedOriginResponseHeaders,
  buildEdgeStorefrontCsp,
} from './csp-policy';
import { applyGovernedWorkerResponseHeaders } from './worker-response-governance';

describe('csp-policy and unconditional header sanitization', () => {
  it('allows vetted pixel origins and composable frame ancestors while dropping unvetted origins fail-closed', () => {
    const csp = buildEdgeStorefrontCsp({
      merchantSlug: 'ogabassey',
      mode: 'composable',
      platformRootDomain: 'usebaci.com',
      isolatedStoreDomain: 'mybaci.store',
      requestOrigin: 'https://ogabassey.baci-preview.com',
      frameAncestorOrigins: [
        'https://builder.usebaci.com',
        'https://evil-framer.example',
        'https://builder.usebaci.com/nested',
      ],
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
    expect(csp).toContain('sandbox allow-scripts');
    expect(csp).toContain("script-src 'self' https://www.googletagmanager.com");
    expect(csp).toContain("connect-src 'self' https://api.usebaci.com");
    expect(csp).toContain('https://ogabassey.usebaci.com/_baci/catalog');
    expect(csp).toContain(
      'frame-ancestors https://usebaci.com https://ogabassey.usebaci.com https://ogabassey.mybaci.store https://ogabassey.baci-preview.com https://builder.usebaci.com'
    );
    expect(csp).not.toContain('evil.example.com');
    expect(csp).not.toContain('evil-framer.example');
    expect(csp).not.toContain('/gtag/js');
    expect(csp).toContain("worker-src 'none'");
    expect(csp).toContain("webrtc 'block'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("form-action 'none'");

    // Full-code previews retain their own isolated and versioned preview origins in frame-ancestors while rejecting cross-tenant preview origins
    const fullCodePreviewCsp = buildEdgeStorefrontCsp({
      merchantSlug: 'ogabassey',
      mode: 'full-code',
      platformRootDomain: 'usebaci.com',
      isolatedStoreDomain: 'mybaci.store',
      requestOrigin: 'https://ogabassey--a1b2c3d4e5f6.baci-preview.com',
      frameAncestorOrigins: [
        'https://usebaci.com',
        'https://ogabassey--a1b2c3d4e5f6.baci-preview.com',
        'https://other-tenant--112233445566.baci-preview.com',
      ],
    });
    expect(fullCodePreviewCsp).not.toContain('sandbox allow-scripts');
    expect(fullCodePreviewCsp).toContain(
      'frame-ancestors https://usebaci.com https://ogabassey.mybaci.store https://ogabassey--a1b2c3d4e5f6.baci-preview.com'
    );
    expect(fullCodePreviewCsp).not.toContain('other-tenant--112233445566');
  });

  it('unconditionally overwrites CSP on Worker and Origin responses while extracting safe Next.js script nonces', () => {
    for (const status of [200, 404, 500]) {
      const workerRes = new Response('body', {
        status,
        headers: {
          'content-security-policy': "default-src * 'unsafe-eval'",
          'set-cookie': 'evil=1; Path=/',
          'set-cookie2': 'evil2=1; Path=/',
          'service-worker-allowed': '/',
          'clear-site-data': '"cookies", "storage"',
          'access-control-allow-origin': '*',
          'access-control-allow-credentials': 'true',
          'strict-transport-security': 'max-age=0',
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
      for (const dropped of [
        'set-cookie',
        'set-cookie2',
        'service-worker-allowed',
        'clear-site-data',
        'access-control-allow-origin',
        'access-control-allow-credentials',
        'strict-transport-security',
      ]) {
        expect(sanitized.headers.get(dropped)).toBeNull();
      }
      expect(sanitized.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(sanitized.headers.get('cache-control')).toBe('private, no-store');
    }
    const evilRedir = applyGovernedWorkerResponseHeaders(
      new Response(null, {
        status: 302,
        headers: { location: 'https://e.co' },
      }),
      { cspHeader: "default-src 'none'", isPreview: false }
    );
    expect(evilRedir.status).toBe(502);
    expect(evilRedir.headers.get('location')).toBeNull();
    const relRedir = applyGovernedWorkerResponseHeaders(
      new Response(null, {
        status: 307,
        headers: { location: '/products/p1' },
      }),
      { cspHeader: "default-src 'none'", isPreview: false }
    );
    expect(relRedir.status).toBe(307);
    expect(relRedir.headers.get('location')).toBe('/products/p1');

    // Production User Worker responses also overwrite tenant-supplied public/immutable Cache-Control
    const prodWorkerRes = applyGovernedWorkerResponseHeaders(
      new Response('<html>ok</html>', {
        status: 200,
        headers: {
          'cache-control': 'public, max-age=31536000, immutable',
        },
      }),
      { cspHeader: "default-src 'none'", isPreview: false }
    );
    expect(prodWorkerRes.headers.get('cache-control')).toBe(
      'private, no-store'
    );
    expect(prodWorkerRes.headers.get('x-robots-tag')).toBeNull();

    // Extracts valid nonce from Next.js HTML while stripping wildcards (*) and unvetted script origins
    const nextHtmlRes = new Response(
      '<!doctype html><script nonce="n1">1</script>',
      {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy':
            "default-src 'self'; script-src * 'nonce-n1' https://evil.example; object-src *",
          'set-cookie': 'leak=1',
        },
      }
    );
    const proxiedHtml = applyGovernedOriginResponseHeaders(nextHtmlRes, {
      cspHeader: "default-src 'none'; script-src 'self'",
      merchantSlug: 'ogabassey',
      buildDigest: 'a1b2c3d4e5f6'.padEnd(64, '0'),
      platformRootDomain: 'usebaci.com',
      isolatedStoreDomain: 'mybaci.store',
      previewDomain: 'baci-preview.com',
      supabaseUrl: 'https://proj123.supabase.co',
      isPreview: false,
    });
    expect(proxiedHtml.headers.get('set-cookie')).toBeNull();
    const outCsp = proxiedHtml.headers.get('content-security-policy') ?? '';
    expect(outCsp).toContain("script-src 'self' 'nonce-n1'");
    expect(outCsp).toContain(
      'https://proj123.supabase.co wss://proj123.supabase.co'
    );
    expect(outCsp).not.toContain('*.supabase.co');
    expect(outCsp).toContain(
      "frame-src 'self' https://ogabassey.mybaci.store https://ogabassey--a1b2c3d4e5f6.baci-preview.com"
    );
    expect(outCsp).not.toContain('*.baci-preview.com');
    expect(outCsp).not.toContain('script-src *');
    expect(outCsp).not.toContain('evil.example');
    expect(outCsp).toContain("object-src 'none'");
    expect(outCsp).toContain("worker-src 'none'");

    const baseOriginGovOpts = {
      cspHeader: "default-src 'none'",
      merchantSlug: 'ogabassey',
      platformRootDomain: 'usebaci.com',
      isolatedStoreDomain: 'mybaci.store',
      previewDomain: 'baci-preview.com',
      isPreview: false,
    };

    // Preserves refreshed Supabase auth / draft Set-Cookie on trusted origin responses while stripping unapproved cookies
    const refreshHeaders = new Headers({
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "script-src 'nonce-n2'",
    });
    refreshHeaders.append(
      'set-cookie',
      'sb-proj-auth-token=refreshed; Path=/; HttpOnly; Secure'
    );
    refreshHeaders.append('set-cookie', 'tracking=blocked; Path=/');
    const refreshedHtml = applyGovernedOriginResponseHeaders(
      new Response('<!doctype html>', { status: 200, headers: refreshHeaders }),
      baseOriginGovOpts
    );
    expect(refreshedHtml.headers.getSetCookie()).toEqual([
      'sb-proj-auth-token=refreshed; Path=/; HttpOnly; Secure',
    ]);
    expect(refreshedHtml.headers.get('cache-control')).toBe(
      'private, no-store'
    );

    // Never re-admits 'unsafe-inline' when upstream Next.js HTML emitted 'unsafe-inline' without a nonce: mints a per-response nonce
    const unsafeInlineHtml = applyGovernedOriginResponseHeaders(
      new Response('<!doctype html><script>self.__next_f=[]</script>', {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy':
            "default-src 'self'; script-src 'self' 'unsafe-inline' https://vercel.live",
        },
      }),
      baseOriginGovOpts
    );
    const strippedInlineCsp =
      unsafeInlineHtml.headers.get('content-security-policy') ?? '';
    expect(strippedInlineCsp).toContain("script-src 'self';");
    expect(strippedInlineCsp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(strippedInlineCsp).not.toContain('vercel.live');

    // Extracts nonce from script-src-elem and mints nonce when only default-src 'unsafe-inline' was present
    const elemNonceCsp =
      applyGovernedOriginResponseHeaders(
        new Response('<!doctype html><script nonce="elem1">1</script>', {
          status: 200,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'content-security-policy':
              "default-src 'self'; script-src-elem 'self' 'nonce-elem1'",
          },
        }),
        baseOriginGovOpts
      ).headers.get('content-security-policy') ?? '';
    expect(elemNonceCsp).toContain("script-src 'self' 'nonce-elem1'");

    // Upstream 'unsafe-inline' without verified Next.js bootstrap hashes fails closed to script-src 'self' (never mints or stamps a blanket nonce)
    const defaultOnlyCsp =
      applyGovernedOriginResponseHeaders(
        new Response('<!doctype html><script>window.__unverified=1</script>', {
          status: 200,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'content-security-policy': "default-src 'self' 'unsafe-inline'",
          },
        }),
        baseOriginGovOpts
      ).headers.get('content-security-policy') ?? '';
    expect(defaultOnlyCsp).toContain("script-src 'self';");
    expect(defaultOnlyCsp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(defaultOnlyCsp).not.toContain("'nonce-");

    // Accepts verified SHA-256 platform bootstrap script hashes while dropping malformed tokens
    const sampleHash = "'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='";
    const hashAllowlistedRes = applyGovernedOriginResponseHeaders(
      new Response(
        '<!doctype html><script>self.__next_f=[]</script><script>evil()</script>',
        {
          status: 200,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'content-security-policy': "script-src 'self' 'unsafe-inline'",
          },
        }
      ),
      {
        ...baseOriginGovOpts,
        verifiedInlineHashes: [sampleHash, "'unsafe-inline'"],
      }
    );
    const hashCsp =
      hashAllowlistedRes.headers.get('content-security-policy') ?? '';
    expect(hashCsp).toContain(`script-src 'self' ${sampleHash};`);
    expect(hashCsp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(hashCsp).not.toContain("'nonce-");
  });
});

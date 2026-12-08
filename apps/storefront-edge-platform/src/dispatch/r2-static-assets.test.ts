import { describe, expect, it } from 'vitest';
import {
  readBoundedRequestBody,
  serveR2StaticAsset,
  terminalResponse,
} from './r2-static-assets';
import type { TenantEdgeDescriptor } from './tenant-routing';

const DIGEST = 'a'.repeat(64);
const TENANT: TenantEdgeDescriptor = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  merchantSlug: 'orbit-gadgets',
  scriptName: 'sf_orbit_1',
  buildDigest: DIGEST,
  claimedRoutes: ['/'],
  edgeSwitchedAtMs: null,
};

describe('r2-static-assets', () => {
  it('constructs governed terminal responses with no-store and optional noindex', () => {
    const res = terminalResponse(500, true);
    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('enforces tenant-scoped R2 keys, expectedSlug, digest checks, GET/HEAD, and preview cache headers', async () => {
    const seenKeys: string[] = [];
    const bucket = {
      async head(key: string) {
        seenKeys.push(`HEAD:${key}`);
        return key ===
          `releases/${TENANT.merchantId}/previews/${DIGEST}/assets/declared/hero`
          ? { size: 42, httpMetadata: { contentType: 'image/webp' } }
          : null;
      },
      async get(key: string) {
        seenKeys.push(`GET:${key}`);
        if (key.endsWith('/client.a1b2c3d4e5f6.js')) {
          return {
            body: 'console.log(1)',
            httpMetadata: { contentType: 'application/javascript' },
          };
        }
        if (
          key ===
          `releases/${TENANT.merchantId}/${'b'.repeat(64)}/assets/declared/hero`
        ) {
          return {
            body: 'superseded-release-image',
            httpMetadata: { contentType: 'image/webp' },
          };
        }
        if (
          key ===
          `releases/${TENANT.merchantId}/${'b'.repeat(64)}/assets/client.001122334455.js`
        ) {
          return {
            body: 'console.log("prior-release-bundle")',
            httpMetadata: { contentType: 'application/javascript' },
          };
        }
        if (
          key ===
          `releases/${TENANT.merchantId}/${DIGEST}/assets/declared/brand-mark`
        ) {
          return {
            body: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
            httpMetadata: { contentType: 'image/svg+xml' },
          };
        }
        return null;
      },
    };

    const getRes = await serveR2StaticAsset(
      bucket,
      TENANT,
      'client.a1b2c3d4e5f6.js',
      undefined,
      'GET',
      false
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('access-control-allow-origin')).toBe('*');
    expect(getRes.headers.get('access-control-allow-credentials')).toBeNull();
    expect(getRes.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable'
    );
    expect(getRes.headers.get('content-security-policy')).toBe(
      "default-src 'none'; sandbox; frame-ancestors 'none'"
    );
    const svgRes = await serveR2StaticAsset(
      bucket,
      TENANT,
      `${DIGEST}/declared/brand-mark`,
      'orbit-gadgets',
      'GET',
      false
    );
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get('content-type')).toBe('image/svg+xml');
    expect(svgRes.headers.get('content-security-policy')).toBe(
      "default-src 'none'; sandbox; frame-ancestors 'none'"
    );
    expect(seenKeys[0]).toBe(
      `GET:releases/${TENANT.merchantId}/${DIGEST}/assets/client.a1b2c3d4e5f6.js`
    );

    const headPreview = await serveR2StaticAsset(
      bucket,
      TENANT,
      `${DIGEST}/declared/hero`,
      'orbit-gadgets',
      'HEAD',
      true
    );
    expect(headPreview.status).toBe(200);
    expect(headPreview.headers.get('access-control-allow-origin')).toBe('*');
    expect(headPreview.headers.get('content-length')).toBe('42');
    expect(headPreview.headers.get('cache-control')).toBe('private, no-store');
    expect(headPreview.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    // Explicitly 64-hex versioned asset from a superseded production release remains 200 immutable ONLY when listed as previousBuildDigest
    const supersededProd = await serveR2StaticAsset(
      bucket,
      { ...TENANT, previousBuildDigest: 'b'.repeat(64) },
      `${'b'.repeat(64)}/declared/hero`,
      'orbit-gadgets',
      'GET',
      false
    );
    expect(supersededProd.status).toBe(200);
    expect(supersededProd.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable'
    );
    // Unpromoted preview or rolled-back explicit 64-hex digest is rejected with 404 on production hosts
    expect(
      (
        await serveR2StaticAsset(
          bucket,
          TENANT,
          `${'b'.repeat(64)}/declared/hero`,
          'orbit-gadgets',
          'GET',
          false
        )
      ).status
    ).toBe(404);
    // Content-hashed client.<12hex>.js from an in-flight prior release resolves ONLY when listed as previousBuildDigest, and returns 404 once rolled back or superseded
    const priorBundle = await serveR2StaticAsset(
      bucket,
      { ...TENANT, previousBuildDigest: 'b'.repeat(64) },
      'client.001122334455.js',
      undefined,
      'GET',
      false
    );
    expect(priorBundle.status).toBe(200);
    expect(priorBundle.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable'
    );
    const rolledBackBundle = await serveR2StaticAsset(
      bucket,
      TENANT,
      'client.001122334455.js',
      undefined,
      'GET',
      false
    );
    expect(rolledBackBundle.status).toBe(404);

    // Mismatched expectedSlug, preview build-digest mismatch, and missing object all fail closed with 404
    expect(
      (
        await serveR2StaticAsset(
          bucket,
          TENANT,
          `${DIGEST}/declared/hero`,
          'other-tenant',
          'GET',
          false
        )
      ).status
    ).toBe(404);
    expect(
      (
        await serveR2StaticAsset(
          bucket,
          TENANT,
          `${'b'.repeat(64)}/declared/hero`,
          'orbit-gadgets',
          'GET',
          true
        )
      ).status
    ).toBe(404);
    expect(
      (
        await serveR2StaticAsset(
          bucket,
          TENANT,
          `${'c'.repeat(64)}/declared/hero`,
          'orbit-gadgets',
          'GET',
          false
        )
      ).status
    ).toBe(404);
    expect(
      (
        await serveR2StaticAsset(
          bucket,
          TENANT,
          'missing.js',
          undefined,
          'GET',
          false
        )
      ).status
    ).toBe(404);
    const postRes = await serveR2StaticAsset(
      bucket,
      TENANT,
      'client.a1b2c3d4e5f6.js',
      undefined,
      'POST',
      false
    );
    expect(postRes.status).toBe(405);
    expect(postRes.headers.get('allow')).toBe('GET, HEAD');

    // Incremental stream reader accepts exact limit and cancels oversized stream early
    const exactReq = new Request('https://orbit.example/api/forms/submit', {
      method: 'POST',
      body: new Uint8Array(1024),
    });
    const exactRead = await readBoundedRequestBody(exactReq, 1024);
    expect(exactRead.ok).toBe(true);

    let cancelled = false;
    const hugeStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(600));
      },
      cancel() {
        cancelled = true;
      },
    });
    const overRead = await readBoundedRequestBody(
      new Request('https://orbit.example/api/forms/submit', {
        method: 'POST',
        body: hugeStream,
        duplex: 'half',
      } as RequestInit),
      1024
    );
    expect(overRead.ok).toBe(false);
    expect(cancelled).toBe(true);
  });
});

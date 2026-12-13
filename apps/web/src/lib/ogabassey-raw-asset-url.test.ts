import { describe, expect, it } from 'vitest';
import { DEFAULT_MEDIA_CDN_ORIGIN } from '@/config/cdn';
import { unwrapOgabasseyRawAssetUrl } from './ogabassey-raw-asset-url';

describe('unwrapOgabasseyRawAssetUrl', () => {
  it('unwraps absolute /image/ CDN transform URLs back to raw origin assets', () => {
    expect(
      unwrapOgabasseyRawAssetUrl(
        `${DEFAULT_MEDIA_CDN_ORIGIN}/image/width=384,quality=75,format=jpeg/core-assets/products/maxitech-f0hm00hcus-20261207.avif`
      )
    ).toBe(
      `${DEFAULT_MEDIA_CDN_ORIGIN}/core-assets/products/maxitech-f0hm00hcus-20261207.avif`
    );
  });

  it('unwraps same-origin /cdn-image/ URLs preserving only ?v=', () => {
    expect(
      unwrapOgabasseyRawAssetUrl(
        '/cdn-image/width=384,quality=75,format=jpeg/core-assets/products/maxitech-f0hm00hcus-20261207.avif?v=2&extra=ignore'
      )
    ).toBe(
      `${DEFAULT_MEDIA_CDN_ORIGIN}/core-assets/products/maxitech-f0hm00hcus-20261207.avif?v=2`
    );
  });

  it('normalizes legacy /products/ asset paths under /cdn-image/', () => {
    expect(
      unwrapOgabasseyRawAssetUrl(
        '/cdn-image/width=640,quality=75,format=avif/products/phone.avif?v=9'
      )
    ).toBe(`${DEFAULT_MEDIA_CDN_ORIGIN}/core-assets/products/phone.avif?v=9`);
  });

  it('returns null for non-transform URLs and disallowed asset paths', () => {
    expect(
      unwrapOgabasseyRawAssetUrl(
        `${DEFAULT_MEDIA_CDN_ORIGIN}/core-assets/products/phone.avif`
      )
    ).toBeNull();
    expect(
      unwrapOgabasseyRawAssetUrl('/cdn-image/width=384/private/secret.avif')
    ).toBeNull();
    expect(
      unwrapOgabasseyRawAssetUrl('https://example.com/image/width=384/a.avif')
    ).toBeNull();
  });
});

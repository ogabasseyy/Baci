// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  injectWorkerPreviewBootstrapState,
  mapPreviewAssetUrl,
  normalizeWorkerCssForPreviewVault,
  resolveOwnedMerchantSlug,
  rewriteWorkerPreviewAssetUrls,
} from './worker-preview-html';

describe('worker-preview-html', () => {
  it('resolves valid owned merchant slugs and fails closed on missing or malformed slugs', async () => {
    const okSlug = await resolveOwnedMerchantSlug({
      merchantId: '11111111-1111-4111-8111-111111111111',
      supabase: {
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { slug: 'orbit-gadgets' },
                error: null,
              }),
            }),
          }),
        }),
      } as never,
    });
    expect(okSlug).toBe('orbit-gadgets');

    await expect(
      resolveOwnedMerchantSlug({
        merchantId: '11111111-1111-4111-8111-111111111111',
        supabase: {
          from: () => ({
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { slug: 'BAD_SLUG' },
                  error: null,
                }),
              }),
            }),
          }),
        } as never,
      })
    ).rejects.toThrow('NOT_FOUND');
  });

  it('normalizes CSS/HTML preview asset URLs, maps asset entries, and injects sanitized preview state', () => {
    const digest = 'a'.repeat(64);
    const aliases = new Map([['m-catprod-123', 'catalog-product-hero']]);
    const css = normalizeWorkerCssForPreviewVault(
      `.hero{background:url("/published/orbit-gadgets/${digest}/assets/m-catprod-123")}`,
      digest,
      aliases
    );
    expect(css).toContain('/assets/catalog-product-hero');

    const html = rewriteWorkerPreviewAssetUrls(
      `<img src="/published/orbit-gadgets/${digest}/assets/hero-banner" />`,
      'orbit-gadgets',
      digest,
      { 'hero-banner': 'https://preview.baci.test/resource/t1/assets/hero' }
    );
    expect(html).toContain('https://preview.baci.test/resource/t1/assets/hero');

    expect(
      mapPreviewAssetUrl('/assets/hero-banner', undefined, {
        'hero-banner': 'https://preview.baci.test/resource/t1/assets/hero',
      })
    ).toBe('https://preview.baci.test/resource/t1/assets/hero');

    const injected = injectWorkerPreviewBootstrapState(
      '<script id="__BACI_STOREFRONT_STATE__" type="application/json">{"workerOrigin":"https://orbit-gadgets.mybaci.store"}</script>',
      {
        revision: '1:1',
        products: [],
        facets: { brands: [], conditions: [], totalMatches: 0 },
      },
      { 'hero-banner': 'https://preview.baci.test/resource/t1/assets/hero' }
    );
    expect(injected).toContain('"workerOrigin":null');
    expect(injected).toContain('"previewAssets"');
  });
});

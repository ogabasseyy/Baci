// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_PDP_PRIMARY_IMAGE_MIN_SRCSET_WIDTH } from '@/components/storefront/ogabassey/config/product-media';

vi.mock('server-only', () => ({}));

// Restore the REAL next/image getImageProps (the global vitest.setup mocks
// next/image with only a `default` export) so both the rendered <picture> and
// the preload hint build their srcSets through the identical production path.
vi.mock('next/image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/image')>();
  return { ...actual };
});

const preloadMock = vi.hoisted(() => vi.fn());

vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>();
  return {
    ...actual,
    preconnect: vi.fn(),
    prefetchDNS: vi.fn(),
    preload: preloadMock,
  };
});

import { OgabasseyPdpCriticalProductImage } from '@/components/storefront/ogabassey/pdp/critical-product-image';
import { preloadOgabasseyPdpProductResources } from './ogabassey-pdp-product-resource-hints';

const CDN_PRODUCT_IMAGE =
  'https://cdn.ogabassey.com/core-assets/products/z-fold-7.avif';

describe('OgaBassey PDP image preload-vs-render parity', () => {
  beforeEach(() => {
    preloadMock.mockClear();
  });

  it('renders and preloads a byte-identical AVIF srcSet through the shared builders', () => {
    // RENDER side: what the PDP hero <picture> paints for AVIF-capable browsers.
    const markup = renderToStaticMarkup(
      <OgabasseyPdpCriticalProductImage
        alt="Galaxy"
        fallbackImage={CDN_PRODUCT_IMAGE}
      />
    );

    // PRELOAD side: the resource-hint the shell emits for the same image.
    preloadOgabasseyPdpProductResources({ src: CDN_PRODUCT_IMAGE });
    expect(preloadMock).toHaveBeenCalledTimes(1);
    const [href, options] = preloadMock.mock.calls[0] as [
      string,
      { imageSizes?: string; imageSrcSet?: string; type?: string },
    ];
    const preloadedAvifSrcSet = options.imageSrcSet ?? '';

    // Both sides must be non-empty explicit AVIF, and byte-identical.
    // A storefront-relative photo would route cache misses through a function.
    const picture = new DOMParser().parseFromString(markup, 'text/html');
    const source = picture.querySelector('source[type="image/avif"]');
    const renderedAvifSrcSet = source?.getAttribute('srcset') ?? '';
    const fallback = picture.querySelector('img');
    expect(source?.getAttribute('sizes')).toBe(options.imageSizes);
    const cdn = new URL(CDN_PRODUCT_IMAGE).origin;
    expect(new URL(href).origin).toBe(cdn);
    expect(new URL(fallback?.getAttribute('src') ?? '').origin).toBe(cdn);
    for (const set of [
      renderedAvifSrcSet,
      fallback?.getAttribute('srcset') ?? '',
    ]) {
      for (const candidate of set.split(/,\s+/)) {
        const [url] = candidate.trim().split(/\s+/);
        expect(new URL(url).origin).toBe(cdn);
      }
    }
    expect(renderedAvifSrcSet).toContain('format=avif');
    expect(options.type).toBe('image/avif');
    expect(preloadedAvifSrcSet).toBe(renderedAvifSrcSet);
    const widths = Array.from(
      renderedAvifSrcSet.matchAll(/ (\d+)w(?:,|$)/g),
      ([, width]) => Number(width)
    );
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(
      OGABASSEY_PDP_PRIMARY_IMAGE_MIN_SRCSET_WIDTH
    );
    expect(widths).toContain(640);
    expect(Math.max(...widths)).toBeGreaterThan(1080);

    // Neither side may reintroduce the poisonable auto/jpeg cache keys.
    for (const srcSet of [renderedAvifSrcSet, preloadedAvifSrcSet]) {
      expect(srcSet).not.toContain('format=auto');
      expect(srcSet).not.toContain('format=jpeg');
      expect(srcSet).not.toContain('format=png');
    }
  });
});

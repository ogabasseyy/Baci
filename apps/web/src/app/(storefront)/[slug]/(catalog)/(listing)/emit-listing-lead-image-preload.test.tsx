// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>();
  return { ...actual, preload: vi.fn() };
});

vi.mock('next/image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/image')>();
  return { ...actual };
});

import { preload } from 'react-dom';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import {
  CATEGORY_CAROUSEL_IMAGE_HEIGHT,
  CATEGORY_CAROUSEL_IMAGE_SIZES,
  CATEGORY_CAROUSEL_IMAGE_WIDTH,
  CATEGORY_CAROUSEL_MAX_SRCSET_WIDTH,
  STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
  STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH,
} from '@/components/storefront/ogabassey/components/product-grid-image-sizes';
import {
  emitListingLeadImagePreload,
  emitProductIndexLeadImagePreload,
} from './emit-listing-lead-image-preload';
import { PRODUCT_INDEX_CARD_IMAGE_SIZES } from './products/product-index-card';

const CDN_IMAGE =
  'https://cdn.ogabassey.com/core-assets/products/migrated/itel-it5033.webp';
const EXTERNAL_IMAGE =
  'https://xyz.supabase.co/storage/v1/object/public/products/phone.jpg';

describe('emitListingLeadImagePreload', () => {
  beforeEach(() => {
    vi.mocked(preload).mockClear();
  });

  it('matches CdnFormatImage AVIF preload href, srcset, sizes, fetchPriority, and type verbatim', () => {
    emitListingLeadImagePreload({
      src: CDN_IMAGE,
      width: CATEGORY_CAROUSEL_IMAGE_WIDTH,
      height: CATEGORY_CAROUSEL_IMAGE_HEIGHT,
      sizes: CATEGORY_CAROUSEL_IMAGE_SIZES,
      maxSrcSetWidth: CATEGORY_CAROUSEL_MAX_SRCSET_WIDTH,
    });

    const helperCall = vi.mocked(preload).mock.calls[0];
    vi.mocked(preload).mockClear();

    renderToStaticMarkup(
      <CdnFormatImage
        src={CDN_IMAGE}
        alt="Itel IT5033"
        width={CATEGORY_CAROUSEL_IMAGE_WIDTH}
        height={CATEGORY_CAROUSEL_IMAGE_HEIGHT}
        sizes={CATEGORY_CAROUSEL_IMAGE_SIZES}
        maxSrcSetWidth={CATEGORY_CAROUSEL_MAX_SRCSET_WIDTH}
        loading="eager"
        fetchPriority="high"
        preload
      />
    );

    const componentCall = vi.mocked(preload).mock.calls[0];
    expect(helperCall).toEqual(componentCall);
    expect(helperCall[0]).toContain('format=avif');
    expect(helperCall[1]).toMatchObject({
      as: 'image',
      fetchPriority: 'high',
      imageSizes: CATEGORY_CAROUSEL_IMAGE_SIZES,
      type: 'image/avif',
    });
  });

  it('preloads ProductIndexCard CDN leads with matching 280x280 bounded srcSet parameters', () => {
    emitProductIndexLeadImagePreload(CDN_IMAGE);

    const helperCall = vi.mocked(preload).mock.calls[0];
    vi.mocked(preload).mockClear();

    renderToStaticMarkup(
      <CdnFormatImage
        src={CDN_IMAGE}
        alt="Itel IT5033"
        width={STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION}
        height={STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION}
        sizes={PRODUCT_INDEX_CARD_IMAGE_SIZES}
        maxSrcSetWidth={STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH}
        loading="eager"
        fetchPriority="high"
        preload
      />
    );

    expect(helperCall).toEqual(vi.mocked(preload).mock.calls[0]);
  });

  it('preloads non-CDN fallback images with CdnFormatImage parity and without forcing type="image/avif"', () => {
    emitProductIndexLeadImagePreload(EXTERNAL_IMAGE);

    const helperCall = vi.mocked(preload).mock.calls[0];
    vi.mocked(preload).mockClear();

    renderToStaticMarkup(
      <CdnFormatImage
        src={EXTERNAL_IMAGE}
        alt="Phone"
        width={STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION}
        height={STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION}
        sizes={PRODUCT_INDEX_CARD_IMAGE_SIZES}
        maxSrcSetWidth={STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH}
        loading="eager"
        fetchPriority="high"
        preload
      />
    );

    expect(helperCall).toEqual(vi.mocked(preload).mock.calls[0]);
    expect(helperCall[0]).toContain(EXTERNAL_IMAGE);
    expect(helperCall[1]).toMatchObject({
      as: 'image',
      fetchPriority: 'high',
      imageSizes: PRODUCT_INDEX_CARD_IMAGE_SIZES,
    });
    expect(helperCall[1]).not.toHaveProperty('type');
  });

  it('is a no-op for blank or placeholder images', () => {
    emitListingLeadImagePreload(null);
    emitListingLeadImagePreload(undefined);
    emitProductIndexLeadImagePreload('');
    emitProductIndexLeadImagePreload('   ');
    emitProductIndexLeadImagePreload('/placeholder.svg');
    emitProductIndexLeadImagePreload('/placeholder.png?v=1');

    expect(preload).not.toHaveBeenCalled();
  });
});

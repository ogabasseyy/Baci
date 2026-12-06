import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/image', async (importOriginal) => ({
  // Keep the REAL getImageProps: the migrated <picture> path builds its AVIF
  // srcSet through it (via CdnFormatImage); stubbing it would hide the URL
  // regressions this suite exists to catch.
  ...(await importOriginal<typeof import('next/image')>()),
  default: (props: Record<string, unknown>) => (
    <img
      {...Object.fromEntries(
        Object.entries(props).filter(([key]) => key !== 'fill')
      )}
      alt={String(props.alt ?? '')}
    />
  ),
}));

const commerce = vi.hoisted(
  () => ({ value: null }) as { value: { productForCart: { image: string } } | null }
);

vi.mock('./critical-commerce-state-context.client', () => ({
  useOptionalOgabasseyPdpCriticalCommerce: () => commerce.value,
  useOgabasseyPdpCriticalCommerce: () => commerce.value,
  OgabasseyPdpCriticalCommerceProvider: ({
    children,
  }: {
    children: ReactNode;
  }) => children,
}));

import { OgabasseyPdpCriticalProductImage } from './critical-product-image';

const VARIANT_IMAGE = 'https://cdn.ogabassey.com/variant.avif';
const BASE_IMAGE = 'https://cdn.ogabassey.com/base.avif';

describe('OgabasseyPdpCriticalProductImage', () => {
  it('renders the selected variant image above the fold', () => {
    commerce.value = { productForCart: { image: VARIANT_IMAGE } };

    render(
      <OgabasseyPdpCriticalProductImage
        alt="Test phone"
        fallbackImage={BASE_IMAGE}
        initialImage={VARIANT_IMAGE}
      />
    );

    expect(screen.getByAltText('Test phone')).toHaveAttribute(
      'src',
      VARIANT_IMAGE
    );
  });

  it('removes the image instead of reusing a known-broken source when all candidates fail', async () => {
    commerce.value = { productForCart: { image: VARIANT_IMAGE } };

    render(
      <OgabasseyPdpCriticalProductImage
        alt="Test phone"
        fallbackImage={BASE_IMAGE}
        initialImage={VARIANT_IMAGE}
      />
    );

    act(() => {
      fireEvent.error(screen.getByAltText('Test phone'));
    });
    fireEvent.error(await screen.findByAltText('Test phone'));

    expect(screen.queryByAltText('Test phone')).not.toBeInTheDocument();
  });

  it('falls back to the base image when the above-the-fold image 404s', async () => {
    commerce.value = { productForCart: { image: VARIANT_IMAGE } };

    render(
      <OgabasseyPdpCriticalProductImage
        alt="Test phone"
        fallbackImage={BASE_IMAGE}
        initialImage={VARIANT_IMAGE}
      />
    );

    const image = screen.getByAltText('Test phone');
    expect(image).toHaveAttribute('src', VARIANT_IMAGE);

    // The CDN 404s the variant image -> the LCP image must fall back to the
    // product's base image instead of staying broken above the fold.
    act(() => {
      fireEvent.error(image);
    });

    await waitFor(() => {
      expect(screen.getByAltText('Test phone')).toHaveAttribute('src', BASE_IMAGE);
    });
  });

  it('renders an inline non-AVIF fallback img when AVIF initial image fails and variant chunk import rejects', async () => {
    const cdnVariant =
      'https://cdn.ogabassey.com/core-assets/products/pixel-9-pro-variant.avif';
    const cdnFallback =
      'https://cdn.ogabassey.com/core-assets/products/pixel-9-pro-base.avif';
    commerce.value = { productForCart: { image: cdnVariant } };

    vi.resetModules();
    vi.doMock('./critical-product-image-variant.client', () => {
      throw new Error('ChunkLoadError: failed to load variant image chunk');
    });

    try {
      const { OgabasseyPdpCriticalProductImage: IsolatedProductImage } =
        await import('./critical-product-image');

      render(
        <IsolatedProductImage
          alt="Pixel 9 Pro"
          fallbackImage={cdnFallback}
          initialImage={cdnVariant}
        />
      );

      const initial = screen.getByAltText('Pixel 9 Pro');
      Object.defineProperty(initial, 'currentSrc', {
        configurable: true,
        value:
          'https://cdn.ogabassey.com/image/width=640,quality=35,format=avif/core-assets/products/pixel-9-pro-variant.avif',
      });

      act(() => {
        fireEvent.error(initial);
      });

      const inlineFallback = await screen.findByAltText('Pixel 9 Pro');
      expect(inlineFallback).toHaveAttribute(
        'src',
        'https://cdn.ogabassey.com/image/width=750,quality=35,format=jpeg/core-assets/products/pixel-9-pro-variant.avif'
      );
      expect(inlineFallback.closest('picture')).toBeNull();
      expect(inlineFallback).toHaveStyle({
        position: 'absolute',
        width: '100%',
        height: '100%',
      });

      act(() => {
        fireEvent.error(inlineFallback);
      });

      const baseFallback = await screen.findByAltText('Pixel 9 Pro');
      expect(baseFallback).toHaveAttribute(
        'src',
        'https://cdn.ogabassey.com/image/width=750,quality=35,format=jpeg/core-assets/products/pixel-9-pro-base.avif'
      );

      act(() => {
        fireEvent.error(baseFallback);
      });

      expect(screen.queryByAltText('Pixel 9 Pro')).not.toBeInTheDocument();
    } finally {
      vi.doUnmock('./critical-product-image-variant.client');
      vi.resetModules();
    }
  });
});

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product as CartProduct } from '@/lib/products';
import {
  OgabasseyPdpCriticalCommerceContext,
  type OgabasseyPdpCriticalCommerceState,
} from './critical-commerce-state-context.client';
import { CriticalProductImageController } from './critical-product-image-controller.client';

let failVariantChunk = false;

vi.mock('./critical-product-image-variant.client', () => {
  if (failVariantChunk) {
    throw new Error('ChunkLoadError');
  }
  return {
    CriticalProductVariantImage: ({
      alt,
      disableAvifTier,
      onError,
      src,
    }: {
      alt: string;
      disableAvifTier: boolean;
      onError: () => void;
      src: string;
    }) => (
      <img
        alt={alt}
        data-disable-avif={String(disableAvifTier)}
        data-testid="variant-image"
        onError={onError}
        src={src}
      />
    ),
  };
});

function createCommerceState(image: string): OgabasseyPdpCriticalCommerceState {
  return {
    addToCartBlockedAttempt: 0,
    addToCartBlocker: null,
    canAddToCart: true,
    currency: { code: 'NGN', locale: 'en-NG', symbol: '₦' },
    explicitSelectedAxes: [],
    handleAddToCart: vi.fn(),
    handleAttributeSelection: vi.fn(),
    handleDecrementCartQuantity: vi.fn(),
    handleIncrementCartQuantity: vi.fn(),
    isAtMaxQuantity: false,
    isAtMinCartQuantity: true,
    maxQuantity: 10,
    productForCart: {
      id: 'prod-1',
      image,
      name: 'iPhone 15',
      price: 1000000,
    } as CartProduct,
    quantity: 1,
    quantityInCart: 0,
    renderableVariantAxes: [],
    routeOfferMissingActive: false,
    selectedAttributes: {},
    setQuantity: vi.fn(),
    variantAxisOptions: {},
    variantCount: 0,
    variants: [],
  };
}

function renderWithCommerce(image: string, ui: ReactNode) {
  return render(
    <OgabasseyPdpCriticalCommerceContext.Provider
      value={createCommerceState(image)}
    >
      {ui}
    </OgabasseyPdpCriticalCommerceContext.Provider>
  );
}

describe('CriticalProductImageController', () => {
  beforeEach(() => {
    failVariantChunk = false;
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.resetModules();
  });

  it('renders initial children when initialImage is healthy and returns null when empty', () => {
    const { container, rerender } = render(
      <CriticalProductImageController
        alt="iPhone 15"
        fallbackImage="https://cdn.ogabassey.com/fallback.jpg"
        initialImage="https://cdn.ogabassey.com/initial.jpg"
      >
        <img alt="iPhone 15" src="https://cdn.ogabassey.com/initial.jpg" />
      </CriticalProductImageController>
    );

    expect(screen.getByAltText('iPhone 15')).toBeInTheDocument();
    expect(container.querySelector('span')?.style.display).toBe('contents');

    rerender(
      <CriticalProductImageController
        alt="iPhone 15"
        fallbackImage="https://cdn.ogabassey.com/fallback.jpg"
        initialImage=""
      >
        <img alt="iPhone 15" src="" />
      </CriticalProductImageController>
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('disables AVIF tier on format=avif error and falls back when non-AVIF fails', async () => {
    const { container } = render(
      <CriticalProductImageController
        alt="iPhone 15"
        fallbackImage="https://cdn.ogabassey.com/fallback.jpg"
        initialImage="https://cdn.ogabassey.com/initial.jpg"
      >
        <img alt="iPhone 15" src="https://cdn.ogabassey.com/initial.jpg" />
      </CriticalProductImageController>
    );

    const initialImg = screen.getByAltText('iPhone 15') as HTMLImageElement;
    Object.defineProperty(initialImg, 'currentSrc', {
      configurable: true,
      value: 'https://cdn.ogabassey.com/image/format=avif/initial.jpg',
    });
    fireEvent.error(initialImg);

    const avifRecovered = await screen.findByTestId('variant-image');
    expect(avifRecovered).toHaveAttribute('data-disable-avif', 'true');
    expect(avifRecovered).toHaveAttribute(
      'src',
      'https://cdn.ogabassey.com/initial.jpg'
    );

    fireEvent.error(avifRecovered);
    await waitFor(() => {
      expect(screen.getByTestId('variant-image')).toHaveAttribute(
        'src',
        'https://cdn.ogabassey.com/fallback.jpg'
      );
    });

    fireEvent.error(screen.getByTestId('variant-image'));
    await waitFor(() => {
      expect(container).toBeEmptyDOMElement();
    });
  });

  it('recovers immediately via ref callback when initial img is already broken on mount', async () => {
    render(
      <CriticalProductImageController
        alt="iPhone 15"
        fallbackImage="https://cdn.ogabassey.com/fallback.jpg"
        initialImage="https://cdn.ogabassey.com/initial.jpg"
      >
        <img
          alt="iPhone 15"
          ref={(node) => {
            if (!node) return;
            Object.defineProperty(node, 'currentSrc', {
              configurable: true,
              value: 'https://cdn.ogabassey.com/initial.jpg',
            });
            Object.defineProperty(node, 'complete', {
              configurable: true,
              value: true,
            });
            Object.defineProperty(node, 'naturalWidth', {
              configurable: true,
              value: 0,
            });
          }}
          src="https://cdn.ogabassey.com/initial.jpg"
        />
      </CriticalProductImageController>
    );

    const fallbackImg = await screen.findByTestId('variant-image');
    expect(fallbackImg).toHaveAttribute(
      'src',
      'https://cdn.ogabassey.com/fallback.jpg'
    );
  });

  it('switches to variant image when commerce context image updates', async () => {
    renderWithCommerce(
      'https://cdn.ogabassey.com/blue-variant.jpg',
      <CriticalProductImageController
        alt="iPhone 15"
        fallbackImage="https://cdn.ogabassey.com/fallback.jpg"
        initialImage="https://cdn.ogabassey.com/initial.jpg"
      >
        <img alt="iPhone 15" src="https://cdn.ogabassey.com/initial.jpg" />
      </CriticalProductImageController>
    );

    const variantImg = await screen.findByTestId('variant-image');
    expect(variantImg).toHaveAttribute(
      'src',
      'https://cdn.ogabassey.com/blue-variant.jpg'
    );
  });

  it('renders inline fallback img when dynamic variant chunk import fails', async () => {
    vi.resetModules();
    vi.doMock('./critical-product-image-variant.client', () => {
      throw new Error('Chunk load failed');
    });

    const { CriticalProductImageController: FreshController } = await import(
      './critical-product-image-controller.client'
    );

    render(
      <FreshController
        alt="iPhone 15"
        fallbackImage="/placeholder.svg"
        initialImage="https://cdn.ogabassey.com/initial.jpg"
      >
        <img alt="iPhone 15" src="https://cdn.ogabassey.com/initial.jpg" />
      </FreshController>
    );

    const initialImg = screen.getByAltText('iPhone 15') as HTMLImageElement;
    Object.defineProperty(initialImg, 'currentSrc', {
      configurable: true,
      value: 'https://cdn.ogabassey.com/initial.jpg',
    });
    fireEvent.error(initialImg);

    const inlineFallback = await screen.findByAltText('iPhone 15');
    expect(inlineFallback).toHaveAttribute('data-ogabassey-pdp-image', 'true');
    expect(inlineFallback.getAttribute('src')).toContain('data:image/svg+xml');
  });
});

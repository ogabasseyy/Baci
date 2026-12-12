import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OGABASSEY_PDP_PRIMARY_IMAGE_SIZES } from '@/components/storefront/ogabassey/config/product-media';
import { OgabasseyPdpCriticalProductImage } from './critical-product-image';

vi.mock('next/image', async (importOriginal) =>
  importOriginal<typeof import('next/image')>()
);

const CDN_IMAGE =
  'https://cdn.ogabassey.com/core-assets/products/pixel-9-pro.avif';

describe('Ogabassey PDP server product picture', () => {
  it('renders AVIF and fallback candidates in the initial picture', () => {
    render(
      <OgabasseyPdpCriticalProductImage alt="Pixel 9 Pro" fallbackImage={CDN_IMAGE} />
    );

    const image = screen.getByRole('img', { name: 'Pixel 9 Pro' });
    expect(image).toHaveAttribute('fetchpriority', 'high');
    expect(image).toHaveAttribute('loading', 'eager');
    expect(image).toHaveAttribute('sizes', OGABASSEY_PDP_PRIMARY_IMAGE_SIZES);
    expect(image.getAttribute('srcset')).toContain('format=jpeg');
    expect(image.parentElement?.querySelector('source')).toHaveAttribute(
      'type',
      'image/avif'
    );
  });

  it('falls back to the JPEG tier after the server-rendered AVIF fails', async () => {
    render(
      <OgabasseyPdpCriticalProductImage alt="Pixel 9 Pro" fallbackImage={CDN_IMAGE} />
    );

    const initial = screen.getByRole('img', { name: 'Pixel 9 Pro' });
    Object.defineProperty(initial, 'currentSrc', {
      value: 'https://cdn.ogabassey.com/image/width=640,quality=35,format=avif/core-assets/products/pixel-9-pro.avif',
    });
    fireEvent.error(initial);

    const fallback = await screen.findByRole('img', { name: 'Pixel 9 Pro' });
    expect(fallback.getAttribute('srcset')).toContain('format=jpeg');
    expect(fallback.closest('picture')).toBeNull();
    fireEvent.error(fallback);
    expect(screen.queryByRole('img', { name: 'Pixel 9 Pro' })).not.toBeInTheDocument();
  });

  it('renders nothing when there is no image', () => {
    const { container } = render(
      <OgabasseyPdpCriticalProductImage alt="Pixel 9 Pro" fallbackImage="" />
    );

    expect(container.firstChild).toBeNull();
  });
});

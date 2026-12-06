import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// Restore real next/image getImageProps so HeroBigImage computes real srcSet rungs.
vi.mock('next/image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/image')>();
  return { ...actual };
});

import { HeroBigImage } from './hero-big-image';
import { TRANSPARENT_PIXEL_SRC } from './hero-mobile-image-config';

describe('HeroBigImage', () => {
  it('renders same-origin AVIF and fallback sources with eager high priority by default', () => {
    const { container } = render(
      <HeroBigImage
        alt="Flagship smartphone"
        src="https://cdn.ogabassey.com/products/flagship.jpg"
      />
    );

    const picture = container.querySelector('picture');
    expect(picture).not.toBeNull();

    const sources = Array.from(container.querySelectorAll('source'));
    const avifSource = sources.find(
      (source) => source.getAttribute('type') === 'image/avif'
    );
    const fallbackDesktopSource = sources.find(
      (source) =>
        !source.getAttribute('type') &&
        source.getAttribute('media') === '(min-width: 768px)'
    );
    const mobileSource = sources.find(
      (source) => source.getAttribute('media') === '(max-width: 767px)'
    );

    expect(avifSource).toBeDefined();
    expect(avifSource?.getAttribute('media')).toBe('(min-width: 768px)');
    expect(avifSource?.getAttribute('srcset')).toContain('/cdn-image/');
    expect(avifSource?.getAttribute('srcset')).toContain('format=avif');

    expect(fallbackDesktopSource).toBeDefined();
    expect(fallbackDesktopSource?.getAttribute('srcset')).toContain(
      '/cdn-image/'
    );

    expect(mobileSource).toBeDefined();
    expect(mobileSource?.getAttribute('srcset')).toBe(TRANSPARENT_PIXEL_SRC);

    const img = container.querySelector('img');
    expect(img).toHaveAttribute('alt', 'Flagship smartphone');
    expect(img).toHaveAttribute('loading', 'eager');
    expect(img).toHaveAttribute('fetchpriority', 'high');
    expect(img?.getAttribute('src')).toContain('/cdn-image/');
  });

  it('uses lazy low-priority CDN URLs when belowIntro is true', () => {
    const { container } = render(
      <HeroBigImage
        alt="Secondary hero device"
        belowIntro
        src="https://cdn.ogabassey.com/products/secondary.jpg"
      />
    );

    const avifSource = container.querySelector('source[type="image/avif"]');
    expect(avifSource?.getAttribute('srcset')).toContain(
      'https://cdn.ogabassey.com/image/'
    );
    expect(avifSource?.getAttribute('srcset')).not.toContain('/cdn-image/');

    const img = container.querySelector('img');
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('fetchpriority', 'low');
    expect(img?.getAttribute('src')).toContain(
      'https://cdn.ogabassey.com/image/'
    );
  });

  it('omits the AVIF source for non-CDN external images while keeping desktop and mobile sources', () => {
    const { container } = render(
      <HeroBigImage
        alt="External banner"
        src="https://images.example.com/banner.jpg"
      />
    );

    expect(container.querySelector('source[type="image/avif"]')).toBeNull();
    expect(
      container.querySelector('source[media="(min-width: 768px)"]')
    ).not.toBeNull();
    expect(
      container.querySelector('source[media="(max-width: 767px)"]')
    ).toHaveAttribute('srcset', TRANSPARENT_PIXEL_SRC);
  });
});

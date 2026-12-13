// @vitest-environment jsdom

import { fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unwrapOgabasseyRawAssetUrl } from '@/lib/ogabassey-raw-asset-url';
import { CdnFormatImage } from './cdn-format-image';

const preloadSpy = vi.hoisted(() => vi.fn());

vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>();
  return { ...actual, preload: preloadSpy };
});

vi.mock('next/image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/image')>();
  return { ...actual };
});

const CDN = 'https://cdn.ogabassey.com';
const RAW_AVIF = `${CDN}/core-assets/products/maxitech-f0hm00hcus-20261207.avif`;
const RAW_AVIF_ALT = `${CDN}/core-assets/products/maxitech-364k5ua-20261207.avif`;
const NON_AVIF_JPG = `${CDN}/core-assets/products/phone-640.jpg`;

function fireImageError(container: HTMLElement, currentSrc: string) {
  const img = container.querySelector('img') as HTMLImageElement;
  Object.defineProperty(img, 'currentSrc', {
    configurable: true,
    value: currentSrc,
  });
  fireEvent.error(img);
}

describe('CdnFormatImage raw-origin fallback', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    preloadSpy.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('falls back from failed format=avif and failed format=jpeg transforms to the direct CDN asset URL before invoking onError', () => {
    const onError = vi.fn();
    const { container } = render(
      <CdnFormatImage
        alt="Lenovo IdeaCentre AIO"
        height={280}
        onError={onError}
        sizes="(max-width: 768px) 50vw, 280px"
        src={RAW_AVIF}
        width={280}
      />
    );

    expect(container.querySelector('img')).not.toBeNull();
    expect(container.querySelector('source[type="image/avif"]')).not.toBeNull();

    // 1. Browser tries the AVIF transform tier and cdn-transformer fails with 500.
    fireImageError(
      container,
      `${CDN}/image/width=384,quality=75,format=avif/core-assets/products/maxitech-f0hm00hcus-20261207.avif`
    );

    expect(container.querySelector('source[type="image/avif"]')).toBeNull();
    expect(onError).not.toHaveBeenCalled();

    // 2. Browser retries the JPEG transform fallback and cdn-transformer fails again.
    fireImageError(
      container,
      `${CDN}/image/width=384,quality=75,format=jpeg/core-assets/products/maxitech-f0hm00hcus-20261207.avif`
    );

    const rawImg = container.querySelector('img') as HTMLImageElement;
    expect(rawImg.getAttribute('src')).toBe(RAW_AVIF);
    expect(rawImg.getAttribute('srcset')).toBeNull();
    expect(rawImg.getAttribute('sizes')).toBeNull();
    expect(onError).not.toHaveBeenCalled();

    // 3. If the raw CDN asset itself fails, the error propagates to onError once.
    fireImageError(container, RAW_AVIF);

    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('does not attempt raw AVIF fallback when disableAvifTier is true and forwards JPEG errors to onError', () => {
    const onError = vi.fn();
    const { container } = render(
      <CdnFormatImage
        alt="Lenovo IdeaCentre AIO"
        disableAvifTier
        height={280}
        onError={onError}
        sizes="(max-width: 768px) 50vw, 280px"
        src={RAW_AVIF}
        width={280}
      />
    );

    expect(container.querySelector('source[type="image/avif"]')).toBeNull();
    fireImageError(
      container,
      `${CDN}/image/width=384,quality=75,format=jpeg/core-assets/products/maxitech-f0hm00hcus-20261207.avif`
    );

    const afterImg = container.querySelector('img') as HTMLImageElement;
    expect(afterImg.getAttribute('src')).toContain('format=jpeg');
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('resets raw-fallback state when src cycles from A to B and back to A on a reused instance', () => {
    const { container, rerender } = render(
      <CdnFormatImage
        alt="Lenovo IdeaCentre AIO"
        height={280}
        sizes="(max-width: 768px) 50vw, 280px"
        src={RAW_AVIF}
        width={280}
      />
    );

    fireImageError(
      container,
      `${CDN}/image/width=384,quality=75,format=avif/core-assets/products/maxitech-f0hm00hcus-20261207.avif`
    );
    fireImageError(
      container,
      `${CDN}/image/width=384,quality=75,format=jpeg/core-assets/products/maxitech-f0hm00hcus-20261207.avif`
    );

    expect(container.querySelector('img')?.getAttribute('src')).toBe(RAW_AVIF);

    // Cycle to B, then back to A.
    rerender(
      <CdnFormatImage
        alt="Lenovo ThinkCentre"
        height={280}
        sizes="(max-width: 768px) 50vw, 280px"
        src={RAW_AVIF_ALT}
        width={280}
      />
    );
    expect(container.querySelector('source[type="image/avif"]')).not.toBeNull();

    rerender(
      <CdnFormatImage
        alt="Lenovo IdeaCentre AIO"
        height={280}
        sizes="(max-width: 768px) 50vw, 280px"
        src={RAW_AVIF}
        width={280}
      />
    );

    expect(container.querySelector('source[type="image/avif"]')).not.toBeNull();
    expect(container.querySelector('img')?.getAttribute('src')).toContain(
      'format=jpeg'
    );
  });

  it('unwraps same-origin /cdn-image/ AVIF transform URLs to raw CDN asset URL preserving only ?v=', () => {
    expect(
      unwrapOgabasseyRawAssetUrl(
        '/cdn-image/width=384,quality=75,format=jpeg/core-assets/products/maxitech-f0hm00hcus-20261207.avif?v=2&extra=ignore'
      )
    ).toBe(`${RAW_AVIF}?v=2`);

    const onError = vi.fn();
    const { container } = render(
      <CdnFormatImage
        alt="Hero Showcase"
        height={280}
        onError={onError}
        sizes="(max-width: 768px) 100vw, 280px"
        src="/cdn-image/width=384,quality=75,format=jpeg/core-assets/products/maxitech-f0hm00hcus-20261207.avif?v=2"
        width={280}
      />
    );

    const img = container.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toContain('/cdn-image/');
    expect(container.querySelector('source[type="image/avif"]')).not.toBeNull();

    fireImageError(
      container,
      '/cdn-image/width=384,quality=75,format=avif/core-assets/products/maxitech-f0hm00hcus-20261207.avif?v=2'
    );
    expect(container.querySelector('source[type="image/avif"]')).toBeNull();
    expect(onError).not.toHaveBeenCalled();

    fireImageError(
      container,
      '/cdn-image/width=384,quality=75,format=jpeg/core-assets/products/maxitech-f0hm00hcus-20261207.avif?v=2'
    );
    const rawImg = container.querySelector('img') as HTMLImageElement;
    expect(rawImg.getAttribute('src')).toBe(`${RAW_AVIF}?v=2`);
    expect(rawImg.getAttribute('srcset')).toBeNull();
    expect(rawImg.getAttribute('sizes')).toBeNull();
    expect(onError).not.toHaveBeenCalled();

    fireImageError(container, `${RAW_AVIF}?v=2`);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('keeps initial preload tiers transformed and preserves explicit dimensions on raw AVIF fallback', () => {
    const onError = vi.fn();
    const { container } = render(
      <CdnFormatImage
        alt="Hero Showcase"
        height={280}
        onError={onError}
        preload
        sizes="(max-width: 768px) 100vw, 280px"
        src={RAW_AVIF}
        width={280}
      />
    );

    const avifSource = container.querySelector('source[type="image/avif"]');
    expect(avifSource?.getAttribute('srcset')).toContain('format=avif');
    expect(preloadSpy).toHaveBeenCalledWith(
      expect.stringContaining('format=avif'),
      expect.objectContaining({ type: 'image/avif' })
    );
    expect(container.querySelector('img')?.getAttribute('src')).toContain(
      'format=jpeg'
    );

    fireImageError(
      container,
      `${CDN}/image/width=384,quality=75,format=avif/core-assets/products/maxitech-f0hm00hcus-20261207.avif`
    );
    preloadSpy.mockClear();
    fireImageError(
      container,
      `${CDN}/image/width=384,quality=75,format=jpeg/core-assets/products/maxitech-f0hm00hcus-20261207.avif`
    );

    const rawImg = container.querySelector('img') as HTMLImageElement;
    expect(rawImg.getAttribute('src')).toBe(RAW_AVIF);
    expect(rawImg.getAttribute('width')).toBe('280');
    expect(rawImg.getAttribute('height')).toBe('280');
    expect(preloadSpy).toHaveBeenCalledWith(
      RAW_AVIF,
      expect.objectContaining({ as: 'image', type: 'image/avif' })
    );
    expect(preloadSpy).not.toHaveBeenCalledWith(
      expect.stringContaining('format='),
      expect.anything()
    );
    expect(onError).not.toHaveBeenCalled();
  });

  it('keeps 2-tier onError propagation without raw fallback for non-AVIF .jpg origin URLs', () => {
    const onError = vi.fn();
    const { container } = render(
      <CdnFormatImage
        alt="Smartphone"
        height={280}
        onError={onError}
        sizes="(max-width: 768px) 50vw, 280px"
        src={NON_AVIF_JPG}
        width={280}
      />
    );

    fireImageError(
      container,
      `${CDN}/image/width=384,quality=75,format=avif/core-assets/products/phone-640.jpg`
    );
    expect(onError).not.toHaveBeenCalled();

    fireImageError(
      container,
      `${CDN}/image/width=384,quality=75,format=jpeg/core-assets/products/phone-640.jpg`
    );
    expect(container.querySelector('img')?.getAttribute('src')).toContain(
      'format=jpeg'
    );
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

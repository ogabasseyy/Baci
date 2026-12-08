// @vitest-environment jsdom

import { fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CdnFormatImage } from './cdn-format-image';

vi.mock('next/image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/image')>();
  return { ...actual };
});

const CDN = 'https://cdn.ogabassey.com';
const RAW_AVIF = `${CDN}/core-assets/products/maxitech-f0hm00hcus-20261207.avif`;

describe('CdnFormatImage raw-origin fallback', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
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

    const img = container.querySelector('img') as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(container.querySelector('source[type="image/avif"]')).not.toBeNull();

    // 1. Browser tries the AVIF transform tier and cdn-transformer fails with 500.
    Object.defineProperty(img, 'currentSrc', {
      configurable: true,
      value: `${CDN}/image/width=384,quality=75,format=avif/core-assets/products/maxitech-f0hm00hcus-20261207.avif`,
    });
    fireEvent.error(img);

    expect(container.querySelector('source[type="image/avif"]')).toBeNull();
    expect(onError).not.toHaveBeenCalled();

    // 2. Browser retries the JPEG transform fallback and cdn-transformer fails again.
    const updatedImg = container.querySelector('img') as HTMLImageElement;
    Object.defineProperty(updatedImg, 'currentSrc', {
      configurable: true,
      value: `${CDN}/image/width=384,quality=75,format=jpeg/core-assets/products/maxitech-f0hm00hcus-20261207.avif`,
    });
    fireEvent.error(updatedImg);

    const rawImg = container.querySelector('img') as HTMLImageElement;
    expect(rawImg.getAttribute('src')).toBe(RAW_AVIF);
    expect(rawImg.getAttribute('srcset')).toBeNull();
    expect(rawImg.getAttribute('sizes')).toBeNull();
    expect(onError).not.toHaveBeenCalled();

    // 3. If the raw CDN asset itself fails, the error propagates to onError once.
    Object.defineProperty(rawImg, 'currentSrc', {
      configurable: true,
      value: RAW_AVIF,
    });
    fireEvent.error(rawImg);

    expect(onError).toHaveBeenCalledTimes(1);
  });
});

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OGABASSEY_PDP_PRIMARY_IMAGE_MIN_SRCSET_WIDTH,
  OGABASSEY_PDP_PRIMARY_IMAGE_QUALITY,
  OGABASSEY_PDP_PRIMARY_IMAGE_SIZES,
} from '@/components/storefront/ogabassey/config/product-media';
import { CriticalProductVariantImage } from './critical-product-image-variant.client';

const cdnFormatImagePropsSpy = vi.fn();

vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: (props: Record<string, unknown>) => {
    cdnFormatImagePropsSpy(props);
    return (
      <img
        alt={String(props.alt ?? '')}
        data-disable-avif={String(Boolean(props.disableAvifTier))}
        onError={props.onError as (() => void) | undefined}
        src={String(props.src ?? '')}
      />
    );
  },
}));

describe('CriticalProductVariantImage', () => {
  beforeEach(() => {
    cdnFormatImagePropsSpy.mockClear();
  });

  it('forwards critical PDP image props and disableAvifTier to CdnFormatImage', () => {
    const onError = vi.fn();

    render(
      <CriticalProductVariantImage
        alt="iPhone 15 Blue"
        disableAvifTier
        onError={onError}
        src="https://cdn.ogabassey.com/iphone-blue.jpg"
      />
    );

    expect(cdnFormatImagePropsSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        alt: 'iPhone 15 Blue',
        'data-ogabassey-pdp-image': 'true',
        decoding: 'sync',
        disableAvifTier: true,
        fetchPriority: 'high',
        fill: true,
        loading: 'eager',
        minSrcSetWidth: OGABASSEY_PDP_PRIMARY_IMAGE_MIN_SRCSET_WIDTH,
        onError,
        quality: OGABASSEY_PDP_PRIMARY_IMAGE_QUALITY,
        sizes: OGABASSEY_PDP_PRIMARY_IMAGE_SIZES,
        src: 'https://cdn.ogabassey.com/iphone-blue.jpg',
      })
    );

    fireEvent.error(screen.getByAltText('iPhone 15 Blue'));
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('supports disableAvifTier=false for normal variant recovery', () => {
    render(
      <CriticalProductVariantImage
        alt="iPhone 15 Black"
        disableAvifTier={false}
        onError={vi.fn()}
        src="https://cdn.ogabassey.com/iphone-black.jpg"
      />
    );

    expect(screen.getByAltText('iPhone 15 Black')).toHaveAttribute(
      'data-disable-avif',
      'false'
    );
  });
});

import { describe, expect, it } from 'vitest';
import {
  OGABASSEY_PDP_PRIMARY_IMAGE_MIN_SRCSET_WIDTH,
  OGABASSEY_PDP_PRIMARY_IMAGE_QUALITY,
  OGABASSEY_PDP_PRIMARY_IMAGE_SIZES,
} from '@/components/storefront/ogabassey/config/product-media';
import { getCriticalProductImageInput } from './critical-product-image-props';

describe('getCriticalProductImageInput', () => {
  it('builds eager high-priority PDP image input aligned with product-media config', () => {
    const props = getCriticalProductImageInput(
      'Samsung Galaxy S24 Ultra',
      'https://cdn.ogabassey.com/products/s24-ultra.jpg'
    );

    expect(props).toEqual({
      alt: 'Samsung Galaxy S24 Ultra',
      'data-ogabassey-pdp-image': 'true',
      decoding: 'sync',
      fetchPriority: 'high',
      fill: true,
      loading: 'eager',
      minSrcSetWidth: OGABASSEY_PDP_PRIMARY_IMAGE_MIN_SRCSET_WIDTH,
      quality: OGABASSEY_PDP_PRIMARY_IMAGE_QUALITY,
      sizes: OGABASSEY_PDP_PRIMARY_IMAGE_SIZES,
      src: 'https://cdn.ogabassey.com/products/s24-ultra.jpg',
    });
  });
});

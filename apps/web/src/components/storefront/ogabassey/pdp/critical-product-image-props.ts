import {
  OGABASSEY_PDP_PRIMARY_IMAGE_MIN_SRCSET_WIDTH,
  OGABASSEY_PDP_PRIMARY_IMAGE_QUALITY,
  OGABASSEY_PDP_PRIMARY_IMAGE_SIZES,
} from '@/components/storefront/ogabassey/config/product-media';

export function getCriticalProductImageInput(alt: string, src: string) {
  return {
    alt,
    'data-ogabassey-pdp-image': 'true',
    decoding: 'sync',
    fetchPriority: 'high',
    fill: true,
    preferSameOriginAvif: true,
    loading: 'eager',
    minSrcSetWidth: OGABASSEY_PDP_PRIMARY_IMAGE_MIN_SRCSET_WIDTH,
    quality: OGABASSEY_PDP_PRIMARY_IMAGE_QUALITY,
    sizes: OGABASSEY_PDP_PRIMARY_IMAGE_SIZES,
    src,
  } as const;
}

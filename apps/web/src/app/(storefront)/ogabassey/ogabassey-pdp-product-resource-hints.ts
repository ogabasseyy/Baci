import 'server-only';
import { preconnect, preload } from 'react-dom';
import {
  OGABASSEY_PDP_PRIMARY_IMAGE_MIN_SRCSET_WIDTH,
  OGABASSEY_PDP_PRIMARY_IMAGE_PRELOAD_FALLBACK_WIDTH,
  OGABASSEY_PDP_PRIMARY_IMAGE_QUALITY,
} from '@/components/storefront/ogabassey/config/product-media';
import { OGABASSEY_CDN_ORIGIN } from '@/components/storefront/ogabassey/config/storefront-origins';
import { getCompactOffer } from '@/components/storefront/ogabassey/pdp/compact-offer';
import {
  isOgabasseyCdnImageUrl,
  rewriteOgabasseyTransformUrlFormat,
} from '@/lib/ogabassey-cdn-image-url';
import { ogabasseyFallbackImageLoader } from '@/lib/ogabassey-image-fallback-loader';
import { getOgabasseyImageFormatProps } from '@/lib/ogabassey-image-format-sources';
import { getOgabasseyImagePreloadType } from './ogabassey-image-preload-type';

type ProductResourceHintInput = {
  src: string | null | undefined;
  productId?: string;
  fetchPriority?: 'high' | 'low';
  media?: string;
  omitCdnPreconnect?: boolean;
};

/**
 * Early resource hints for the OgaBassey PDP hero (LCP) image.
 *
 * The preload MUST request byte-identical bytes to whatever the PDP hero
 * element paints, or the browser downloads an unused hint and then fetches the
 * real LCP image separately (the #3004 P1 regression). The PDP hero surfaces
 * — `OgabasseyPdpCriticalProductImage` (critical shell), the LCP skeleton, and
 * the hydrated `ProductMediaGallery` main image — now all render an explicit
 * per-format `<picture>` (AVIF `<source>` + jpeg/png `<img>` fallback) built
 * from the shared `ogabasseyFallbackImageLoader` + `buildOgabasseyAvifSrcSet`,
 * so this hint targets the SAME AVIF tier through the SAME builders.
 *
 * Cloudflare Free ignores `Vary: Accept`, so per-format URLs (not one
 * `format=auto` body) are the only way AVIF-capable browsers get AVIF while
 * non-AVIF browsers get decodable fallback bytes. AVIF-capable browsers (~93%)
 * preload the `image/avif` tier and dedupe it against the `<source>`;
 * non-AVIF browsers skip a preload whose `type` they cannot decode and
 * discover the fallback `<img>` inline in the shell. External (non-CDN) images
 * have no AVIF twin — preload the decodable fallback for everyone.
 */
function preloadOgabasseyPdpHeroImage(
  src: string,
  fetchPriority: 'high' | 'low',
  media?: string,
  productId?: string
): void {
  const heroSizes = getCompactOffer(productId, src).sizes;
  const {
    avifSource,
    imgProps: { srcSet, sizes },
  } = getOgabasseyImageFormatProps({
    alt: '',
    fill: true,
    minSrcSetWidth: OGABASSEY_PDP_PRIMARY_IMAGE_MIN_SRCSET_WIDTH,
    quality: OGABASSEY_PDP_PRIMARY_IMAGE_QUALITY,
    sizes: heroSizes,
    src,
  });

  const fallbackHref = ogabasseyFallbackImageLoader({
    quality: OGABASSEY_PDP_PRIMARY_IMAGE_QUALITY,
    src,
    width: OGABASSEY_PDP_PRIMARY_IMAGE_PRELOAD_FALLBACK_WIDTH,
  });
  const imageSizes = sizes ?? heroSizes;
  const fallbackSrcSet =
    srcSet ??
    `${fallbackHref} ${OGABASSEY_PDP_PRIMARY_IMAGE_PRELOAD_FALLBACK_WIDTH}w`;

  // Preload the exact tier the picture renders. AVIF-capable browsers get the
  // `image/avif` source, so the hint must too (candidate + type parity → one
  // deduped fetch). `null` twins mean a non-CDN image with no AVIF tier: fall
  // back to preloading the decodable fallback for everyone.
  const avifHref = rewriteOgabasseyTransformUrlFormat(fallbackHref, 'avif');
  if (avifHref && avifSource) {
    preload(avifHref, {
      as: 'image',
      fetchPriority,
      ...(media ? { media } : {}),
      imageSizes,
      imageSrcSet: avifSource.srcSet,
      type: 'image/avif',
    });
    return;
  }

  preload(fallbackHref, {
    as: 'image',
    fetchPriority,
    ...(media ? { media } : {}),
    imageSizes,
    imageSrcSet: fallbackSrcSet,
    type: getOgabasseyImagePreloadType(fallbackHref),
  });
}

export function preloadOgabasseyPdpProductResources({
  src,
  productId,
  fetchPriority = 'high',
  media,
  omitCdnPreconnect = false,
}: ProductResourceHintInput): void {
  if (!src) {
    return;
  }

  // `next.config.ts` (`OGABASSEY_PDP_LINK_HEADER_VALUE`) already emits the CDN
  // preconnect HTTP `Link` header on `(www.)?ogabassey.com` for canonical PDP
  // slugs. Retain the runtime preconnect outside those edge-covered routes so
  // other merchant hosts, path tenants, and dotted slugs keep an early hint.
  if (!omitCdnPreconnect && isOgabasseyCdnImageUrl(src)) {
    preconnect(OGABASSEY_CDN_ORIGIN);
  }

  // Keep PDP image hints out of the page body. Next/Vercel resume can drift
  // when rendered <link> nodes precede the first critical-shell host node, so
  // this emits a react-dom preload() rather than a rendered <link>.
  preloadOgabasseyPdpHeroImage(src, fetchPriority, media, productId);
}

export function OgabasseyPdpProductResourceHints(
  input: ProductResourceHintInput
): null {
  preloadOgabasseyPdpProductResources(input);
  return null;
}

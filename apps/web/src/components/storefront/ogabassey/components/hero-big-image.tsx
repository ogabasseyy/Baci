import { getImageProps } from 'next/image';
import { Suspense } from 'react';
import { ogabasseyFallbackImageLoader } from '@/lib/ogabassey-image-fallback-loader';
import { buildOgabasseyAvifSrcSet } from '@/lib/ogabassey-image-format-sources';
import { toOgabasseySameOriginTransformUrl } from '@/lib/ogabassey-same-origin-hero-url';
import { toOgabasseySameOriginSrcSet } from '@/lib/ogabassey-same-origin-srcset';
import {
  capSrcSetWidthRungs,
  DESKTOP_HERO_BIG_MAX_SRCSET_WIDTH,
  DESKTOP_HERO_BIG_MIN_SRCSET_WIDTH,
  DESKTOP_HERO_IMAGE_QUALITY,
  MOBILE_HERO_SOURCE_MEDIA,
  TRANSPARENT_PIXEL_SRC,
} from './hero-mobile-image-config';

const BIG_IMAGE_WIDTH = 800;
const BIG_IMAGE_HEIGHT = 800;
// Desktop-only so the eager LCP image never downloads on mobile, where this
// whole grid is `display:none` and the mobile carousel owns the LCP slot.
const BIG_IMAGE_SOURCE_MEDIA = '(min-width: 768px)';
const BIG_IMAGE_SIZES = '(min-width: 768px) 480px, 1px';

/** Media-scoped desktop hero image. On mobile the `<source media="(max-width: 767px)">`
 *  matches a transparent pixel (zero network), while `<img src>` holds the real
 *  fallback URL so no `fetchpriority="high"` hero `<img>` uses a `data:image/gif` `src`. */
export function HeroBigImage({
  alt,
  belowIntro = false,
  src,
}: {
  alt: string;
  belowIntro?: boolean;
  src: string;
}) {
  const {
    props: { sizes, src: imgSrc, srcSet, ...imgProps },
  } = getImageProps({
    alt,
    decoding: 'async',
    fetchPriority: belowIntro ? 'low' : 'high',
    height: BIG_IMAGE_HEIGHT,
    loader: ogabasseyFallbackImageLoader,
    loading: belowIntro ? 'lazy' : 'eager',
    quality: DESKTOP_HERO_IMAGE_QUALITY,
    sizes: BIG_IMAGE_SIZES,
    src,
    width: BIG_IMAGE_WIDTH,
  });

  const rawFallbackSrcSet =
    capSrcSetWidthRungs(
      srcSet,
      DESKTOP_HERO_BIG_MAX_SRCSET_WIDTH,
      DESKTOP_HERO_BIG_MIN_SRCSET_WIDTH
    ) ?? imgSrc;
  // AVIF twin (per-format URL) so AVIF-capable browsers keep AVIF: CF Free
  // ignores `Vary: Accept`, so one `format=auto` body can't serve both tiers.
  // `null` for external images — the plain `<source>` then serves everyone.
  const rawAvifSrcSet = buildOgabasseyAvifSrcSet(rawFallbackSrcSet);
  const avifSrcSet = belowIntro
    ? rawAvifSrcSet
    : toOgabasseySameOriginSrcSet(rawAvifSrcSet);
  const fallbackSrc = belowIntro
    ? imgSrc
    : toOgabasseySameOriginTransformUrl(imgSrc);
  const fallbackSrcSet = belowIntro
    ? rawFallbackSrcSet
    : (toOgabasseySameOriginSrcSet(rawFallbackSrcSet) ?? fallbackSrc);

  return (
    <picture className="absolute inset-0 block h-full w-full">
      {avifSrcSet ? (
        <Suspense fallback={null}>
          <source
            media={BIG_IMAGE_SOURCE_MEDIA}
            sizes={sizes ?? BIG_IMAGE_SIZES}
            srcSet={avifSrcSet}
            type="image/avif"
          />
        </Suspense>
      ) : null}
      <Suspense fallback={null}>
        <source
          media={BIG_IMAGE_SOURCE_MEDIA}
          sizes={sizes ?? BIG_IMAGE_SIZES}
          srcSet={fallbackSrcSet}
        />
      </Suspense>
      <Suspense fallback={null}>
        <source
          media={MOBILE_HERO_SOURCE_MEDIA}
          srcSet={TRANSPARENT_PIXEL_SRC}
        />
      </Suspense>
      <img
        {...imgProps}
        alt={alt}
        src={fallbackSrc}
        className="h-full w-full object-contain p-4 transition-transform duration-700 group-hover:scale-105"
      />
    </picture>
  );
}

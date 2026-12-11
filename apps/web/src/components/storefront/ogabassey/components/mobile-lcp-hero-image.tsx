import { Suspense } from 'react';
import { getOgabasseyHeroLcpImage } from './hero-lcp-image-descriptor';
import {
  DESKTOP_HERO_SOURCE_MEDIA,
  TRANSPARENT_PIXEL_SRC,
} from './hero-mobile-image-config';

interface MobileLcpHeroImageProps {
  alt: string;
  belowIntro?: boolean;
  imageFit?: 'contain' | 'cover';
  inlineSrc?: string;
  shouldPrioritizeImage: boolean;
  src: string;
}

export function MobileLcpHeroImage({
  alt,
  belowIntro = false,
  imageFit,
  inlineSrc,
  shouldPrioritizeImage,
  src,
}: MobileLcpHeroImageProps) {
  const descriptor = getOgabasseyHeroLcpImage(
    {
      alt,
      imageUrl: src,
      inlineSrc,
    },
    belowIntro ? 'cdn' : 'same-origin'
  );
  if (!descriptor) {
    return null;
  }

  const {
    avifSrcSet,
    imgProps,
    media,
    responsiveSizes,
    sourceSrcSet,
    src: productSrc,
  } = descriptor;

  return (
    <picture className="block h-full w-full">
      {avifSrcSet ? (
        <Suspense fallback={null}>
          <source
            media={media}
            sizes={responsiveSizes}
            srcSet={avifSrcSet}
            type="image/avif"
          />
        </Suspense>
      ) : null}
      <Suspense fallback={null}>
        <source media={media} sizes={responsiveSizes} srcSet={sourceSrcSet} />
      </Suspense>
      <Suspense fallback={null}>
        <source
          media={DESKTOP_HERO_SOURCE_MEDIA}
          srcSet={TRANSPARENT_PIXEL_SRC}
        />
      </Suspense>
      <img
        {...imgProps}
        alt={alt}
        loading={belowIntro ? 'lazy' : imgProps.loading}
        decoding={belowIntro ? 'async' : imgProps.decoding}
        fetchPriority={
          belowIntro ? 'low' : shouldPrioritizeImage ? 'high' : undefined
        }
        src={productSrc}
        className={`h-full w-full ${
          imageFit === 'contain'
            ? 'object-contain object-right'
            : 'object-cover'
        }`}
      />
    </picture>
  );
}

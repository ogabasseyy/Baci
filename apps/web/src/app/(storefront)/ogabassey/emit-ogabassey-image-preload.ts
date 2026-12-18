import 'server-only';
import { preload } from 'react-dom';
import { rewriteOgabasseyTransformUrlFormat } from '@/lib/ogabassey-cdn-image-url';
import { ogabasseyFallbackImageLoader } from '@/lib/ogabassey-image-fallback-loader';
import { getOgabasseyImageFormatProps } from '@/lib/ogabassey-image-format-sources';
import { getOgabasseyImagePreloadType } from './ogabassey-image-preload-type';

interface EmitOgabasseyImagePreloadInput {
  maxSrcSetWidth?: number;
  minSrcSetWidth?: number;
  preloadWidth: number;
  quality: number;
  sizes: string;
  src: string;
}

const DEFAULT_PRELOAD_WIDTH = 750;

function clampPreloadWidth(
  preloadWidth: number,
  minSrcSetWidth?: number,
  maxSrcSetWidth?: number
): number {
  let width =
    Number.isFinite(preloadWidth) && preloadWidth > 0
      ? Math.round(preloadWidth)
      : DEFAULT_PRELOAD_WIDTH;
  if (
    typeof minSrcSetWidth === 'number' &&
    Number.isFinite(minSrcSetWidth) &&
    minSrcSetWidth > 0
  ) {
    width = Math.max(width, minSrcSetWidth);
  }
  if (
    typeof maxSrcSetWidth === 'number' &&
    Number.isFinite(maxSrcSetWidth) &&
    maxSrcSetWidth > 0
  ) {
    width = Math.min(width, maxSrcSetWidth);
  }
  return width;
}

export function emitOgabasseyImagePreload({
  maxSrcSetWidth,
  minSrcSetWidth,
  preloadWidth,
  quality,
  sizes,
  src,
}: EmitOgabasseyImagePreloadInput): void {
  const { avifSource, imgProps } = getOgabasseyImageFormatProps({
    alt: '',
    fill: true,
    maxSrcSetWidth,
    minSrcSetWidth,
    quality,
    sizes,
    src,
  });
  const boundedPreloadWidth = clampPreloadWidth(
    preloadWidth,
    minSrcSetWidth,
    maxSrcSetWidth
  );
  const fallbackHref = ogabasseyFallbackImageLoader({
    quality,
    src,
    width: boundedPreloadWidth,
  });
  const imageSizes = imgProps.sizes ?? sizes;
  const fallbackSrcSet =
    imgProps.srcSet ?? `${fallbackHref} ${boundedPreloadWidth}w`;
  const avifHref = rewriteOgabasseyTransformUrlFormat(fallbackHref, 'avif');

  if (avifHref && avifSource) {
    preload(avifHref, {
      as: 'image',
      fetchPriority: 'high',
      imageSizes: avifSource.sizes ?? imageSizes,
      imageSrcSet: avifSource.srcSet,
      type: 'image/avif',
    });
    return;
  }

  preload(fallbackHref, {
    as: 'image',
    fetchPriority: 'high',
    imageSizes,
    imageSrcSet: fallbackSrcSet,
    type: getOgabasseyImagePreloadType(fallbackHref),
  });
}

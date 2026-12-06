'use client';

import { type ReactNode, useEffect, useState } from 'react';
import {
  OGABASSEY_PDP_PRIMARY_IMAGE_PRELOAD_FALLBACK_WIDTH,
  OGABASSEY_PDP_PRIMARY_IMAGE_QUALITY,
} from '@/components/storefront/ogabassey/config/product-media';
import { ogabasseyFallbackImageLoader } from '@/lib/ogabassey-image-fallback-loader';
import {
  isLocalPlaceholderImageSrc,
  resolveRenderablePlaceholderSrc,
} from '@/lib/placeholder-image-data-uri';
import { useOptionalOgabasseyPdpCriticalCommerce } from './critical-commerce-state-context.client';

type VariantImage =
  (typeof import('./critical-product-image-variant.client'))['CriticalProductVariantImage'];

const FALLBACK_IMG_STYLE = {
  color: 'transparent',
  height: '100%',
  inset: 0,
  objectFit: 'contain',
  position: 'absolute',
  width: '100%',
} as const;

function resolveInlineFallbackSrc(src: string): string {
  if (isLocalPlaceholderImageSrc(src)) {
    return resolveRenderablePlaceholderSrc(src);
  }
  return ogabasseyFallbackImageLoader({
    quality: OGABASSEY_PDP_PRIMARY_IMAGE_QUALITY,
    src,
    width: OGABASSEY_PDP_PRIMARY_IMAGE_PRELOAD_FALLBACK_WIDTH,
  });
}

export function CriticalProductImageController({
  alt,
  children,
  fallbackImage,
  initialImage,
}: {
  alt: string;
  children: ReactNode;
  fallbackImage: string;
  initialImage: string;
}) {
  const commerce = useOptionalOgabasseyPdpCriticalCommerce();
  const [hydrated, setHydrated] = useState(false);
  const [VariantImageComponent, setVariantImageComponent] =
    useState<VariantImage | null>(null);
  const [recoveryChunkFailed, setRecoveryChunkFailed] = useState(false);
  const [brokenImages, setBrokenImages] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [failedAvifImage, setFailedAvifImage] = useState<string | null>(null);

  useEffect(() => setHydrated(true), []);

  function markBroken(src: string) {
    setBrokenImages((previous) =>
      previous.has(src) ? previous : new Set(previous).add(src)
    );
  }

  function recoverInitialImage(image: HTMLImageElement) {
    if (image.currentSrc.includes('format=avif')) {
      setFailedAvifImage(initialImage);
    } else {
      markBroken(initialImage);
    }
  }

  const preferred = hydrated
    ? commerce
      ? commerce.productForCart.image || fallbackImage
      : initialImage || fallbackImage
    : initialImage;
  const src = brokenImages.has(preferred)
    ? brokenImages.has(fallbackImage)
      ? ''
      : fallbackImage
    : preferred;
  const initialFailed =
    brokenImages.has(initialImage) || failedAvifImage === initialImage;
  const needsVariantImage = Boolean(
    src && (src !== initialImage || initialFailed)
  );

  useEffect(() => {
    if (!needsVariantImage || VariantImageComponent) return;
    let cancelled = false;
    void import('./critical-product-image-variant.client')
      .then(({ CriticalProductVariantImage }) => {
        if (!cancelled) {
          setRecoveryChunkFailed(false);
          setVariantImageComponent(() => CriticalProductVariantImage);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRecoveryChunkFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [needsVariantImage, src, VariantImageComponent]);

  if (src && needsVariantImage && VariantImageComponent) {
    return (
      <VariantImageComponent
        alt={alt}
        disableAvifTier={failedAvifImage === src}
        key={src}
        onError={() => markBroken(src)}
        src={src}
      />
    );
  }

  if (src && needsVariantImage && recoveryChunkFailed) {
    return (
      // biome-ignore lint/performance/noImgElement: inline non-AVIF fallback when the dynamic variant image chunk fails to load.
      <img
        alt={alt}
        data-ogabassey-pdp-image="true"
        decoding="sync"
        fetchPriority="high"
        key={src}
        loading="eager"
        onError={() => markBroken(src)}
        src={resolveInlineFallbackSrc(src)}
        style={FALLBACK_IMG_STYLE}
      />
    );
  }

  if (!initialImage || initialFailed) return null;
  return (
    <span
      onErrorCapture={(event) => {
        if (event.target instanceof HTMLImageElement) {
          recoverInitialImage(event.target);
        }
      }}
      ref={(element) => {
        const img = element?.querySelector('img');
        if (img?.currentSrc && img.complete && !img.naturalWidth) {
          recoverInitialImage(img);
        }
      }}
      style={{ display: 'contents' }}
    >
      {children}
    </span>
  );
}

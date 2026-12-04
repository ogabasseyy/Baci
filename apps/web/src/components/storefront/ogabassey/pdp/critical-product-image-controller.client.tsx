'use client';

import { type ReactNode, useEffect, useState } from 'react';
import { useOptionalOgabasseyPdpCriticalCommerce } from './critical-commerce-state-context.client';

type VariantImage =
  (typeof import('./critical-product-image-variant.client'))['CriticalProductVariantImage'];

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
        if (!cancelled) setVariantImageComponent(() => CriticalProductVariantImage);
      })
      .catch(() => {
        // Keep the server picture available if a chunk fails to load.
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

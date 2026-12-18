'use client';

import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import { getCriticalProductImageInput } from './critical-product-image-props';

export function CriticalProductVariantImage({
  alt,
  disableAvifTier,
  onError,
  src,
}: {
  alt: string;
  disableAvifTier: boolean;
  onError: () => void;
  src: string;
}) {
  return (
    <CdnFormatImage
      {...getCriticalProductImageInput(alt, src)}
      disableAvifTier={disableAvifTier}
      onError={onError}
    />
  );
}

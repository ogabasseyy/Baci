import { getImportedImageSrc } from '@/lib/imported-image-src';
import avif from '../components/assets/mobile-hero-devices.avif';
import webp from '../components/assets/mobile-hero-devices.webp';

// The preload and picture must use the same immutable build URL.
export const ACCESS_HERO_AVIF = getImportedImageSrc(avif);
export const ACCESS_HERO_WEBP = getImportedImageSrc(webp);

export function AccessHeroIllustrationPreload() {
  return (
    <link
      rel="preload"
      href={ACCESS_HERO_AVIF}
      as="image"
      type="image/avif"
      fetchPriority="high"
    />
  );
}

import { preload } from 'react-dom';

export const ACCESS_HERO_AVIF = '/ogabassey/mobile-hero-devices.avif';

export function AccessHeroIllustrationPreload() {
  preload(ACCESS_HERO_AVIF, {
    as: 'image',
    type: 'image/avif',
    fetchPriority: 'high',
  });
  return null;
}

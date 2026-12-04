export const ACCESS_HERO_AVIF = '/ogabassey/mobile-hero-devices.avif';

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

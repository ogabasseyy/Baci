import type { AdPlacement } from '../config/ads';

type GptCreativeSize = [number, number];

// One anonymous draw per document, shared across lazy slots. No visitor ID.
let blogArm: 'control' | 'multi' | undefined;

function blogExperiment(path: string, position?: string) {
  if (
    path !== '/23331099951/blog_sidebar_mpu' ||
    !position?.startsWith('blog_') ||
    typeof location === 'undefined' ||
    !/^(www\.)?ogabassey\.com$/.test(location.hostname) ||
    !/^\/blog(?:\/|$)/.test(location.pathname)
  )
    return;
  const now = Date.now();
  if (
    now < Date.parse('2026-12-22T00:00:00+01:00') ||
    now >= Date.parse('2027-01-19T00:00:00+01:00')
  )
    return;
  blogArm ??= Math.random() < 0.5 ? 'control' : 'multi';
  return blogArm;
}

function resolveViewportSizes(
  configuredSizes: ReadonlyArray<readonly [number, number]> | undefined,
  fallbackWidth: number,
  fallbackHeight: number
): GptCreativeSize | GptCreativeSize[] {
  if (!configuredSizes || configuredSizes.length === 0) {
    return [fallbackWidth, fallbackHeight];
  }
  if (configuredSizes.length === 1) {
    return [configuredSizes[0][0], configuredSizes[0][1]];
  }
  return configuredSizes.map(([w, h]): GptCreativeSize => [w, h]);
}

/**
 * Defines the GPT slot for a placement, registering multi-size desktop/mobile
 * mappings when configured so standard AdSense demand pools (728x90, 300x250,
 * 320x100, 320x50) compete inside the same height-locked `AdSlotShell`.
 * Returns null when GPT refuses the definition (for example a duplicate id).
 */
export function defineGptAdSlot(
  googletag: typeof window.googletag,
  slotPath: string,
  id: string,
  {
    width,
    height,
    mobileWidth,
    mobileHeight,
    desktopSizes,
    mobileSizes,
  }: AdPlacement,
  slotTargeting?: Readonly<Record<string, string>>
): googletag.Slot | null {
  const arm = blogExperiment(slotPath, slotTargeting?.slot_position);
  const trialSizes =
    arm === 'multi'
      ? ([
          [300, 250],
          [250, 250],
        ] as const)
      : undefined;
  const desktopSizeArg = resolveViewportSizes(
    trialSizes ?? desktopSizes,
    width,
    height
  );
  const slot = googletag.defineSlot(slotPath, desktopSizeArg, id);
  if (!slot) return null;
  if ((mobileWidth && mobileHeight) || desktopSizes || mobileSizes) {
    const mobileSizeArg = resolveViewportSizes(
      trialSizes ?? mobileSizes,
      mobileWidth || width,
      mobileHeight || height
    );
    const mapping = googletag
      .sizeMapping()
      .addSize([768, 0], desktopSizeArg) // Desktop
      .addSize([0, 0], mobileSizeArg) // Mobile
      .build();
    slot.defineSizeMapping(mapping);
  }
  if (slotTargeting && typeof slot.setTargeting === 'function') {
    if (arm) slot.setTargeting('blog_mpu_test', arm);
    for (const [key, value] of Object.entries(slotTargeting)) {
      if (value) {
        slot.setTargeting(key, value);
      }
    }
  }
  return slot.addService(googletag.pubads());
}

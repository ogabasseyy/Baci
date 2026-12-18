import { describe, expect, it } from 'vitest';
import {
  PLATFORM_AVAILABILITY_NOTE,
  PLATFORM_FEATURE_CATEGORIES,
  PLATFORM_ROADMAP_FEATURES,
  PLATFORM_SPOTLIGHT_FEATURES,
} from '@/config/platform-features';

describe('platform-features catalog', () => {
  it('defines unique spotlight, category, item, and roadmap IDs', () => {
    const spotlightIds = PLATFORM_SPOTLIGHT_FEATURES.map((f) => f.id);
    expect(new Set(spotlightIds).size).toBe(spotlightIds.length);

    const categoryIds = PLATFORM_FEATURE_CATEGORIES.map((c) => c.id);
    expect(new Set(categoryIds).size).toBe(categoryIds.length);

    const itemIds = PLATFORM_FEATURE_CATEGORIES.flatMap((c) =>
      c.items.map((i) => i.id)
    );
    expect(new Set(itemIds).size).toBe(itemIds.length);

    const roadmapIds = PLATFORM_ROADMAP_FEATURES.map((r) => r.id);
    expect(new Set(roadmapIds).size).toBe(roadmapIds.length);
  });

  it('excludes Ogabassey-only modules and unimplemented gifting from live categories', () => {
    const liveText = PLATFORM_FEATURE_CATEGORIES.flatMap((c) =>
      c.items.map((i) => `${i.title} ${i.description}`.toLowerCase())
    ).join('\n');

    for (const excluded of [
      'repairs',
      'imei',
      'trade-in',
      'santa',
      'quiz',
      'giftmodal',
    ]) {
      expect(liveText).not.toContain(excluded);
    }

    expect(PLATFORM_AVAILABILITY_NOTE).toContain(
      'Availability depends on your plan, country'
    );
  });
});

import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FeatureIcon } from '@/components/landing/feature-icon';
import {
  PLATFORM_FEATURE_CATEGORIES,
  PLATFORM_ROADMAP_FEATURES,
  PLATFORM_SPOTLIGHT_FEATURES,
} from '@/config/platform-features';

describe('FeatureIcon', () => {
  it('renders an SVG icon with aria-hidden for every configured feature icon key', () => {
    const iconKeys = new Set([
      ...PLATFORM_SPOTLIGHT_FEATURES.map((f) => f.icon),
      ...PLATFORM_FEATURE_CATEGORIES.flatMap((c) => c.items.map((i) => i.icon)),
      ...PLATFORM_ROADMAP_FEATURES.map((r) => r.icon),
    ]);

    for (const key of iconKeys) {
      const { container } = render(<FeatureIcon name={key} />);
      const svg = container.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg).toHaveAttribute('aria-hidden', 'true');
    }
  });
});

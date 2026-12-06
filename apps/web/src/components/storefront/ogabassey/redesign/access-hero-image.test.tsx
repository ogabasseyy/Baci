import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  ACCESS_HERO_AVIF,
  ACCESS_HERO_WEBP,
  AccessHeroIllustrationPreload,
} from './access-hero-image';

describe('access-hero-image', () => {
  it('exports non-empty static AVIF and WebP illustration URLs', () => {
    expect(typeof ACCESS_HERO_AVIF).toBe('string');
    expect(ACCESS_HERO_AVIF.length).toBeGreaterThan(0);
    expect(typeof ACCESS_HERO_WEBP).toBe('string');
    expect(ACCESS_HERO_WEBP.length).toBeGreaterThan(0);
  });

  it('preloads ACCESS_HERO_AVIF with high fetchPriority and image/avif type', () => {
    render(<AccessHeroIllustrationPreload />);

    const link = document.querySelector('link[rel="preload"]');
    expect(link).not.toBeNull();
    expect(link).toHaveAttribute('as', 'image');
    expect(link).toHaveAttribute('type', 'image/avif');
    expect(link).toHaveAttribute('fetchpriority', 'high');
    expect(link).toHaveAttribute('href', ACCESS_HERO_AVIF);
  });
});

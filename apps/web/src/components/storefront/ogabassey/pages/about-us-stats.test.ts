import { describe, expect, it } from 'vitest';
import {
  buildAboutStats,
  OGABASSEY_DEFAULT_STORY,
} from './about-us-stats';

describe('buildAboutStats', () => {
  it('renders verified Google Maps rating and https link when review authority is present', () => {
    const stats = buildAboutStats({
      isOgabassey: true,
      reviewAuthority: {
        attributionLabel: 'Google Maps',
        googleMapsUrl: 'https://maps.google.com/?cid=13685296923696717853',
        placeId: 'ChIJychoUsKNOxARHWCwVgvx670',
        rating: 4.6,
        reviewsSortedBy: 'relevance',
        source: 'google_maps',
        totalReviews: 269,
      },
    });

    expect(stats[0]).toMatchObject({
      label: 'Google Maps (269 reviews)',
      value: '4.6 / 5',
      href: 'https://maps.google.com/?cid=13685296923696717853',
    });
    expect(stats.map((s) => s.value)).toEqual([
      '4.6 / 5',
      '14 Days',
      'Since 2020',
      '3-in-1',
    ]);
  });

  it('drops non-HTTPS Google Maps links and falls back cleanly when rating is absent', () => {
    const unsafeLinkStats = buildAboutStats({
      isOgabassey: true,
      reviewAuthority: {
        attributionLabel: 'Google Maps',
        googleMapsUrl: 'javascript:alert(1)',
        placeId: 'ChIJ123',
        rating: 4.8,
        reviewsSortedBy: 'relevance',
        source: 'google_maps',
        totalReviews: 40,
      },
    });
    expect(unsafeLinkStats[0]?.href).toBeUndefined();

    const fallbackStats = buildAboutStats({ isOgabassey: false });
    expect(fallbackStats.map((s) => s.value)).toEqual([
      'IMEI Check',
      'Verified',
      'Online Support',
    ]);

    const configuredPolicyStats = buildAboutStats({
      isOgabassey: false,
      returnWindowDays: 7,
    });
    expect(configuredPolicyStats.map((s) => s.value)).toEqual([
      'IMEI Check',
      '7 Days',
      'Verified',
      'Online Support',
    ]);
    expect(configuredPolicyStats[1]?.label).toBe('Published Return Window');
  });

  it('keeps Ogabassey default story factual with Ogabassey Services Limited and Repair Service', () => {
    expect(OGABASSEY_DEFAULT_STORY).toContain('Ogabassey Services Limited');
    expect(OGABASSEY_DEFAULT_STORY).toContain('Ogabassey Repair Service');
    expect(OGABASSEY_DEFAULT_STORY).toContain('IMEI verification');
  });
});

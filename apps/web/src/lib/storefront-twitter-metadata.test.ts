import { describe, expect, it } from 'vitest';
import { buildStorefrontTwitterMetadata } from './storefront-twitter-metadata';

describe('buildStorefrontTwitterMetadata', () => {
  it('emits summary_large_image with merchant brand-matched site and creator handles', () => {
    expect(
      buildStorefrontTwitterMetadata({
        baseUrl: 'https://ogabassey.com',
        businessName: 'Ogabassey',
        title: 'About Ogabassey',
        description: 'Shop phones and laptops.',
        images: ['https://cdn.ogabassey.com/logo.png'],
        socialMedia: { twitter: 'https://x.com/ogabasseyy' },
      })
    ).toEqual({
      card: 'summary_large_image',
      title: 'About Ogabassey',
      description: 'Shop phones and laptops.',
      images: ['https://cdn.ogabassey.com/logo.png'],
      site: '@ogabasseyy',
      creator: '@ogabasseyy',
    });
  });

  it('omits site and creator when no brand-matched handle exists so @usebaci never leaks', () => {
    const twitter = buildStorefrontTwitterMetadata({
      baseUrl: 'https://ada-fashion.example.com',
      businessName: 'Ada Fashion',
      title: 'Ada Fashion',
      description: 'Contemporary fashion store.',
      images: [null],
      socialMedia: { twitter: '@usebaci' },
    });

    expect(twitter).toEqual({
      card: 'summary_large_image',
      title: 'Ada Fashion',
      description: 'Contemporary fashion store.',
      images: ['https://ada-fashion.example.com/opengraph-image'],
    });
    expect(twitter).not.toHaveProperty('site');
    expect(twitter).not.toHaveProperty('creator');
  });
});

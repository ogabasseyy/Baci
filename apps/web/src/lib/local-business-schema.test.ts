import { describe, expect, it } from 'vitest';
import { generateLocalBusinessSchema } from './local-business-schema';
import { safeJsonLdStringify } from './sanitize-json-ld';

describe('generateLocalBusinessSchema', () => {
  it('builds a Store schema delegating PostalAddress resolution and plain-text descriptions', () => {
    const schema = generateLocalBusinessSchema({
      name: 'Ogabassey',
      description: '<p>Phones &amp; Gadgets</p>',
      url: 'https://ogabassey.com',
      logo: 'https://ogabassey.com/logo.png',
      address: {
        street: '2 Olaide Tomori St, Ikeja, Lagos, Nigeria',
      },
      socialMedia: {
        instagram: 'https://instagram.com/ogabassey',
        other: 'https://instagram.com/usebaci',
      },
    });

    expect(schema).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'Store',
      name: 'Ogabassey',
      description: 'Phones &amp; Gadgets',
      url: 'https://ogabassey.com',
      logo: 'https://ogabassey.com/logo.png',
      image: 'https://ogabassey.com/logo.png',
      address: {
        '@type': 'PostalAddress',
        streetAddress: '2 Olaide Tomori St',
        addressLocality: 'Ikeja',
        addressRegion: 'Lagos',
        addressCountry: 'NG',
      },
      sameAs: ['https://instagram.com/ogabassey'],
    });
  });

  it('prefers trustProfile contact and registeredAddress values over direct fallbacks', () => {
    const schema = generateLocalBusinessSchema({
      name: 'Lagos Gadgets',
      url: 'https://lagosgadgets.ng',
      email: 'old@example.com',
      telephone: '+2340000000',
      trustProfile: {
        socialLinks: {},
        derivedLinks: {},
        supportEmail: 'support@lagosgadgets.ng',
        supportPhone: '+2348091112222',
        registeredAddress: {
          street: '10 Admiralty Way',
          city: 'Lekki',
          state: 'Lagos',
          country: 'Nigeria',
        },
      },
    });

    expect(schema.email).toBe('support@lagosgadgets.ng');
    expect(schema.telephone).toBe('+2348091112222');
    expect(schema.address).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '10 Admiralty Way',
      addressLocality: 'Lekki',
      addressRegion: 'Lagos',
      addressCountry: 'NG',
    });
  });

  it('round-trips ampersands and apostrophes in business name and PostalAddress through safeJsonLdStringify without HTML entity corruption', () => {
    const schema = generateLocalBusinessSchema({
      name: "O'Connor Phones & Gadgets",
      url: 'https://oconnor.example?ref=a&b=1',
      address: {
        street: "Plot 12 A & B Close, O'Connor Layout, Ikeja, Lagos, Nigeria",
      },
    });

    const serialized = safeJsonLdStringify(schema);
    expect(serialized).not.toContain('&amp;');
    expect(serialized).not.toContain('&#39;');
    const parsed = JSON.parse(serialized);
    expect(parsed.name).toBe("O'Connor Phones & Gadgets");
    expect(parsed.url).toBe('https://oconnor.example?ref=a&b=1');
    expect(parsed.address).toEqual({
      '@type': 'PostalAddress',
      streetAddress: "Plot 12 A & B Close, O'Connor Layout",
      addressLocality: 'Ikeja',
      addressRegion: 'Lagos',
      addressCountry: 'NG',
    });
  });

  it('threads merchant country for non-NG stores and omits addressCountry when unknown', () => {
    const ghSchema = generateLocalBusinessSchema({
      name: 'Accra Tech',
      url: 'https://accratech.gh',
      country: 'GH',
      address: {
        street: '14 Oxford Street, Osu, Accra',
      },
    });
    expect(ghSchema.address).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '14 Oxford Street',
      addressLocality: 'Osu',
      addressRegion: 'Accra',
      addressCountry: 'GH',
    });

    const unknownCountrySchema = generateLocalBusinessSchema({
      name: 'Global Shop',
      url: 'https://globalshop.example',
      address: {
        street: '10 Main Street',
        city: 'Central',
      },
    });
    expect(unknownCountrySchema.address).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '10 Main Street',
      addressLocality: 'Central',
    });
  });

  it('merges normalized authority profile URLs from trustProfile.socialLinks into sameAs', () => {
    const schema = generateLocalBusinessSchema({
      name: 'Ogabassey',
      url: 'https://ogabassey.com',
      socialMedia: {
        linkedin: 'https://www.linkedin.com/company/ogabasseyy/',
      },
      trustProfile: {
        derivedLinks: {},
        socialLinks: {
          github: 'https://github.com/Ogabassey-Services-Limited',
          crunchbase:
            'https://www.crunchbase.com/organization/ogabassey-services-limited',
        },
      },
    });

    expect(schema.sameAs).toEqual([
      'https://github.com/Ogabassey-Services-Limited',
      'https://www.crunchbase.com/organization/ogabassey-services-limited',
      'https://www.linkedin.com/company/ogabasseyy/',
    ]);
  });

  it('emits hasMap from verified Google Maps review authority URL or placeId fallback', () => {
    const withDirectUrl = generateLocalBusinessSchema({
      name: 'Ogabassey',
      url: 'https://ogabassey.com',
      trustProfile: {
        socialLinks: {},
        derivedLinks: {},
        merchantReviewAuthority: {
          attributionLabel: 'Google Maps',
          googleMapsUrl: 'https://maps.google.com/?cid=13685296923696717853',
          placeId: 'ChIJychoUsKNOxARHWCwVgvx670',
          rating: 4.6,
          reviewsSortedBy: 'relevance',
          source: 'google_maps',
          totalReviews: 269,
        },
      },
    });
    expect(withDirectUrl.hasMap).toBe(
      'https://maps.google.com/?cid=13685296923696717853'
    );
    expect(withDirectUrl.aggregateRating).toEqual({
      '@type': 'AggregateRating',
      ratingValue: 4.6,
      reviewCount: 269,
      bestRating: 5,
      worstRating: 1,
    });

    const withPlaceIdOnly = generateLocalBusinessSchema({
      name: 'Ogabassey',
      url: 'https://ogabassey.com',
      trustProfile: {
        socialLinks: {},
        derivedLinks: {},
        merchantReviewAuthority: {
          attributionLabel: 'Google Maps',
          placeId: 'ChIJychoUsKNOxARHWCwVgvx670',
          reviewsSortedBy: 'relevance',
          source: 'google_maps',
        },
      },
    });
    expect(withPlaceIdOnly.hasMap).toBe(
      'https://www.google.com/maps/search/?api=1&query=Ogabassey&query_place_id=ChIJychoUsKNOxARHWCwVgvx670'
    );
  });
});

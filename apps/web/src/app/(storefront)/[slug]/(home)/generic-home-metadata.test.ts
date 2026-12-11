import { describe, expect, it } from 'vitest';
import {
  buildGenericStorefrontHomeMetadata,
  buildStorefrontLanguageAlternates,
} from './generic-home-metadata';

describe('generic-home-metadata', () => {
  it('emits en-<country> alternate for valid ISO-2 storefronts and x-default only when country is absent or invalid', () => {
    expect(
      buildStorefrontLanguageAlternates('https://acme.example.com', 'ng')
    ).toEqual({
      'en-NG': 'https://acme.example.com',
      'x-default': 'https://acme.example.com',
    });

    expect(
      buildStorefrontLanguageAlternates('https://acme.example.com', 'gh')
    ).toEqual({
      'en-GH': 'https://acme.example.com',
      'x-default': 'https://acme.example.com',
    });

    expect(
      buildStorefrontLanguageAlternates('https://acme.example.com', 'US')
    ).toEqual({
      'en-US': 'https://acme.example.com',
      'x-default': 'https://acme.example.com',
    });

    expect(
      buildStorefrontLanguageAlternates('https://acme.example.com', null)
    ).toEqual({
      'x-default': 'https://acme.example.com',
    });

    expect(
      buildStorefrontLanguageAlternates('https://acme.example.com', 'Nigeria')
    ).toEqual({
      'x-default': 'https://acme.example.com',
    });
  });

  it('builds tenant-scoped metadata without leaking @usebaci handles', () => {
    const metadata = buildGenericStorefrontHomeMetadata({
      baseUrl: 'https://acme.example.com',
      businessName: 'Acme Gadgets',
      categories: [{ name: 'Phones' }, { name: 'Audio' }],
      country: 'US',
      isPublished: true,
      logoUrl: 'https://cdn.example.com/acme-logo.png',
      separator: '|',
      explicitSeparator: '|',
      socialMedia: null,
    });

    expect(metadata.title).toEqual({
      absolute: 'Acme Gadgets | Shop Phones & Audio',
    });
    expect(metadata.alternates).toEqual({
      canonical: 'https://acme.example.com',
      languages: {
        'en-US': 'https://acme.example.com',
        'x-default': 'https://acme.example.com',
      },
    });
    expect(metadata.twitter).toBeDefined();
    expect(metadata.twitter).not.toHaveProperty('site');
    expect(metadata.twitter).not.toHaveProperty('creator');
    expect(metadata.icons).toBeUndefined();
  });

  it('emits only uploaded merchant favicon slots without /favicon.ico fallbacks', () => {
    const metadata = buildGenericStorefrontHomeMetadata({
      baseUrl: 'https://acme.example.com',
      businessName: 'Acme Gadgets',
      country: 'US',
      faviconPng32Url: 'https://cdn.example.com/acme-32.png',
      faviconAppleTouchUrl: 'https://cdn.example.com/acme-apple.png',
      isPublished: true,
      separator: '|',
      socialMedia: null,
    });

    expect(metadata.icons).toEqual({
      icon: 'https://cdn.example.com/acme-32.png',
      shortcut: 'https://cdn.example.com/acme-32.png',
      apple: 'https://cdn.example.com/acme-apple.png',
    });
  });

  it('truncates legacy authored siteTitle over 60 chars cleanly without ellipsis', () => {
    const metadata = buildGenericStorefrontHomeMetadata({
      baseUrl: 'https://acme.example.com',
      businessName: 'Acme Gadgets',
      country: 'US',
      isPublished: true,
      separator: '|',
      siteTitle:
        'Acme Gadgets Flagship Store for Certified Smartphones, Laptops, Audio & Accessories',
      socialMedia: null,
    });

    const title = (metadata.title as { absolute: string }).absolute;
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title).not.toContain('...');
    expect(title).toBe('Acme Gadgets Flagship Store for Certified Smartphones');
  });
});

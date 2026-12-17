import { describe, expect, it } from 'vitest';
import { filterBrandMatchedSocialProfiles } from '@/lib/brand-matched-social-profiles';

describe('filterBrandMatchedSocialProfiles', () => {
  it('keeps profiles whose visible identity matches the merchant brand', () => {
    expect(
      filterBrandMatchedSocialProfiles('Ogabassey', [
        'https://instagram.com/ogabasseyy',
        'https://www.facebook.com/ogabasseyyy',
        'https://x.com/ogabasseyy',
        'https://www.snapchat.com/@ogabassey',
        'https://www.tiktok.com/@ogabasseyy',
        'https://www.youtube.com/@ogabassey',
        'https://www.linkedin.com/company/ogabasseyy',
      ])
    ).toEqual([
      'https://instagram.com/ogabasseyy',
      'https://www.facebook.com/ogabasseyyy',
      'https://x.com/ogabasseyy',
      'https://www.snapchat.com/@ogabassey',
      'https://www.tiktok.com/@ogabasseyy',
      'https://www.youtube.com/@ogabassey',
      'https://www.linkedin.com/company/ogabasseyy',
    ]);
  });

  it('omits unrelated handles instead of asserting false entity identity', () => {
    expect(
      filterBrandMatchedSocialProfiles('Ogabassey', [
        'https://www.tiktok.com/@qynovx',
        'https://twitter.com/sxgtow',
        'https://facebook.com/odvkrk',
        'https://instagram.com/ywzhqv',
        'https://www.snapchat.com/@bvhnuj',
      ])
    ).toEqual([]);
  });

  it('does not accept a profile that matches only a business descriptor', () => {
    expect(
      filterBrandMatchedSocialProfiles('Ada Fashion', [
        'https://twitter.com/fashiondaily',
      ])
    ).toEqual([]);
  });

  it('does not accept an arbitrary suffix after a full brand identity', () => {
    expect(
      filterBrandMatchedSocialProfiles('Ogabassey', [
        'https://instagram.com/ogabasseyfraud',
      ])
    ).toEqual([]);
  });

  it('matches the profile identity when a copied URL includes a section path', () => {
    expect(
      filterBrandMatchedSocialProfiles('Ogabassey', [
        'https://www.youtube.com/@ogabassey/videos',
        'https://www.linkedin.com/company/ogabasseyy/posts',
        'https://notlinkedin.com/company/ogabassey/posts',
      ])
    ).toEqual([
      'https://www.youtube.com/@ogabassey/videos',
      'https://www.linkedin.com/company/ogabasseyy/posts',
    ]);
  });

  it('keeps exact profiles for short brand names and acronyms', () => {
    expect(
      filterBrandMatchedSocialProfiles('MTN', ['https://twitter.com/MTN'])
    ).toEqual(['https://twitter.com/MTN']);
    expect(
      filterBrandMatchedSocialProfiles('KFC', ['https://instagram.com/kfc'])
    ).toEqual(['https://instagram.com/kfc']);
    expect(
      filterBrandMatchedSocialProfiles('LG', ['https://instagram.com/lg'])
    ).toEqual(['https://instagram.com/lg']);
    expect(
      filterBrandMatchedSocialProfiles('HP', ['https://www.youtube.com/@hp'])
    ).toEqual(['https://www.youtube.com/@hp']);
  });

  it('keeps profiles with the controlled use-brand prefix', () => {
    expect(
      filterBrandMatchedSocialProfiles('Baci', [
        'https://instagram.com/usebaci',
        'https://twitter.com/usebaci',
        'https://linkedin.com/company/usebaci',
      ])
    ).toEqual([
      'https://instagram.com/usebaci',
      'https://twitter.com/usebaci',
      'https://linkedin.com/company/usebaci',
    ]);
  });

  it('matches the core brand when the business name has a generic suffix', () => {
    expect(
      filterBrandMatchedSocialProfiles('Ogabassey Nigeria Limited', [
        'https://www.youtube.com/@ogabassey',
      ])
    ).toEqual(['https://www.youtube.com/@ogabassey']);
    expect(
      filterBrandMatchedSocialProfiles('Acme LLC', [
        'https://instagram.com/acme',
      ])
    ).toEqual(['https://instagram.com/acme']);
    expect(
      filterBrandMatchedSocialProfiles('Acme PLC', [
        'https://www.linkedin.com/company/acme',
      ])
    ).toEqual(['https://www.linkedin.com/company/acme']);
  });

  it('matches brand authority profiles on GitHub, Crunchbase, Wikipedia, and canonical Wikidata', () => {
    expect(
      filterBrandMatchedSocialProfiles('Ogabassey', [
        'https://github.com/Ogabassey-Services-Limited',
        'https://www.crunchbase.com/organization/ogabassey-services-limited',
        'https://www.wikidata.org/wiki/Q123456',
        'https://en.wikipedia.org/wiki/Ogabassey',
        'https://github.com/unrelated-vendor',
        'https://www.crunchbase.com/organization/unrelated-vendor',
        'https://en.wikipedia.org/wiki/Unrelated_Company',
      ])
    ).toEqual([
      'https://github.com/Ogabassey-Services-Limited',
      'https://www.crunchbase.com/organization/ogabassey-services-limited',
      'https://www.wikidata.org/wiki/Q123456',
      'https://en.wikipedia.org/wiki/Ogabassey',
    ]);
    expect(
      filterBrandMatchedSocialProfiles('24/7.ai', [
        'https://en.wikipedia.org/wiki/24/7.ai',
        'https://en.wikipedia.org/wiki/24/7_Support',
      ])
    ).toEqual(['https://en.wikipedia.org/wiki/24/7.ai']);
  });

  it('rejects malformed URLs and deduplicates accepted profiles', () => {
    expect(
      filterBrandMatchedSocialProfiles('Test Store', [
        'not-a-url',
        'https://instagram.com/teststore',
        'https://instagram.com/teststore',
      ])
    ).toEqual(['https://instagram.com/teststore']);
  });
});

import { describe, expect, it } from 'vitest';
import { normalizeMerchantSocialLinks } from './normalize-merchant-social-links';

describe('normalizeMerchantSocialLinks', () => {
  it('normalizes social platforms and verified authority profile links', () => {
    expect(
      normalizeMerchantSocialLinks({
        instagram: '@ogabasseyy',
        linkedin: 'https://www.linkedin.com/company/ogabasseyy/',
        github: 'Ogabassey-Services-Limited',
        crunchbase: 'ogabassey-services-limited',
        wikidata: 'Q123456',
        wikipedia: 'https://en.wikipedia.org/wiki/Ogabassey',
      })
    ).toEqual({
      instagram: 'https://www.instagram.com/ogabasseyy',
      linkedin: 'https://www.linkedin.com/company/ogabasseyy/',
      github: 'https://github.com/Ogabassey-Services-Limited',
      crunchbase:
        'https://www.crunchbase.com/organization/ogabassey-services-limited',
      wikidata: 'https://www.wikidata.org/wiki/Q123456',
      wikipedia: 'https://en.wikipedia.org/wiki/Ogabassey',
    });
  });

  it('drops spoofed or invalid authority profile URLs instead of passing them through', () => {
    expect(
      normalizeMerchantSocialLinks({
        github: 'https://evil.example/ogabassey',
        crunchbase: 'https://evil.example/organization/ogabassey',
        wikidata: 'https://evil.example/wiki/Q123',
        wikipedia: 'https://en.wikipedia.org/wiki/Draft:Ogabassey',
      })
    ).toEqual({});
  });
});

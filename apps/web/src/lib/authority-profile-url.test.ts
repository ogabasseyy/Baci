import { describe, expect, it } from 'vitest';
import { normalizeAuthorityProfileUrl } from './authority-profile-url';

describe('normalizeAuthorityProfileUrl', () => {
  it('normalizes GitHub organization handles and profile URLs', () => {
    expect(
      normalizeAuthorityProfileUrl('Ogabassey-Services-Limited', 'github')
    ).toBe('https://github.com/Ogabassey-Services-Limited');
    expect(
      normalizeAuthorityProfileUrl(
        'https://www.github.com/Ogabassey-Services-Limited/',
        'github'
      )
    ).toBe('https://github.com/Ogabassey-Services-Limited');
    expect(
      normalizeAuthorityProfileUrl(
        'https://github.com/Ogabassey-Services-Limited/repo',
        'github'
      )
    ).toBeUndefined();
    expect(
      normalizeAuthorityProfileUrl('https://evil.example/ogabassey', 'github')
    ).toBeUndefined();
  });

  it('normalizes Crunchbase organization slugs and URLs', () => {
    expect(
      normalizeAuthorityProfileUrl('ogabassey-services-limited', 'crunchbase')
    ).toBe(
      'https://www.crunchbase.com/organization/ogabassey-services-limited'
    );
    expect(
      normalizeAuthorityProfileUrl(
        'https://crunchbase.com/organization/Ogabassey-Services-Limited/',
        'crunchbase'
      )
    ).toBe(
      'https://www.crunchbase.com/organization/ogabassey-services-limited'
    );
    expect(
      normalizeAuthorityProfileUrl(
        'https://www.crunchbase.com/person/someone',
        'crunchbase'
      )
    ).toBeUndefined();
  });

  it('normalizes Wikidata Q-IDs and entity URLs', () => {
    expect(normalizeAuthorityProfileUrl('q123456', 'wikidata')).toBe(
      'https://www.wikidata.org/wiki/Q123456'
    );
    expect(
      normalizeAuthorityProfileUrl(
        'https://www.wikidata.org/entity/Q123456',
        'wikidata'
      )
    ).toBe('https://www.wikidata.org/wiki/Q123456');
    expect(normalizeAuthorityProfileUrl('Q0', 'wikidata')).toBeUndefined();
    expect(
      normalizeAuthorityProfileUrl('https://evil.example/wiki/Q123', 'wikidata')
    ).toBeUndefined();
  });

  it('normalizes Wikipedia article URLs and rejects non-article namespaces', () => {
    expect(
      normalizeAuthorityProfileUrl(
        'https://en.wikipedia.org/wiki/Ogabassey',
        'wikipedia'
      )
    ).toBe('https://en.wikipedia.org/wiki/Ogabassey');
    expect(
      normalizeAuthorityProfileUrl(
        'https://en.wikipedia.org/wiki/24/7.ai',
        'wikipedia'
      )
    ).toBe('https://en.wikipedia.org/wiki/24/7.ai');
    expect(
      normalizeAuthorityProfileUrl(
        'https://en.wikipedia.org/wiki/24/7%20Support',
        'wikipedia'
      )
    ).toBe('https://en.wikipedia.org/wiki/24/7_Support');
    expect(
      normalizeAuthorityProfileUrl(
        'https://en.wikipedia.org/wiki/Draft:24/7.ai',
        'wikipedia'
      )
    ).toBeUndefined();
    expect(
      normalizeAuthorityProfileUrl(
        'https://en.wikipedia.org/wiki/Acme%20Corporation',
        'wikipedia'
      )
    ).toBe('https://en.wikipedia.org/wiki/Acme_Corporation');
    expect(
      normalizeAuthorityProfileUrl(
        'https://en.wikipedia.org/wiki/Acme%20%20Corporation',
        'wikipedia'
      )
    ).toBe('https://en.wikipedia.org/wiki/Acme_Corporation');
    expect(
      normalizeAuthorityProfileUrl(
        'https://en.wikipedia.org/wiki/User%20talk:Ogabassey',
        'wikipedia'
      )
    ).toBeUndefined();
    expect(
      normalizeAuthorityProfileUrl(
        'https://en.wikipedia.org/wiki/%20%20',
        'wikipedia'
      )
    ).toBeUndefined();
    expect(
      normalizeAuthorityProfileUrl(
        'https://en.wikipedia.org/wiki/Acme%0ACorporation',
        'wikipedia'
      )
    ).toBeUndefined();
    expect(
      normalizeAuthorityProfileUrl(
        'https://en.wikipedia.org/wiki/Draft:Ogabassey',
        'wikipedia'
      )
    ).toBeUndefined();
    expect(
      normalizeAuthorityProfileUrl('Ogabassey', 'wikipedia')
    ).toBeUndefined();
  });

  it('returns undefined for unsupported platforms or empty values', () => {
    expect(normalizeAuthorityProfileUrl('', 'github')).toBeUndefined();
    expect(
      normalizeAuthorityProfileUrl('https://example.com', 'unknown')
    ).toBeUndefined();
  });
});

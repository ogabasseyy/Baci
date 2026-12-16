import { describe, expect, it } from 'vitest';
import {
  buildFaqPageNode,
  buildStorefrontOrganizationProvider,
  buildStorefrontServiceArea,
  trimTrailingSlash,
} from './build-storefront-service-area';

describe('buildStorefrontServiceArea', () => {
  it('returns Lagos and NG when Ogabassey defaults or resolves to Nigeria', () => {
    expect(buildStorefrontServiceArea(true)).toEqual([
      { '@type': 'City', name: 'Lagos' },
      { '@type': 'Country', name: 'NG' },
    ]);
    expect(buildStorefrontServiceArea(true, ' ng ')).toEqual([
      { '@type': 'City', name: 'Lagos' },
      { '@type': 'Country', name: 'ng' },
    ]);
  });

  it('returns only Country when non-Ogabassey or outside Nigeria', () => {
    expect(buildStorefrontServiceArea(false, null)).toEqual({
      '@type': 'Country',
      name: 'NG',
    });
    expect(buildStorefrontServiceArea(true, 'GH')).toEqual({
      '@type': 'Country',
      name: 'GH',
    });
  });

  it('trims trailing slashes and builds Organization and FAQPage nodes', () => {
    expect(trimTrailingSlash('https://ogabassey.com///')).toBe(
      'https://ogabassey.com'
    );
    expect(
      buildStorefrontOrganizationProvider('Ogabassey', 'https://ogabassey.com')
    ).toEqual({
      '@type': 'Organization',
      '@id': 'https://ogabassey.com/#online-store',
      name: 'Ogabassey',
      url: 'https://ogabassey.com',
    });
    expect(
      buildFaqPageNode('https://ogabassey.com/swap#faq', [
        { question: 'Q?', answer: 'A.' },
      ])
    ).toEqual({
      '@type': 'FAQPage',
      '@id': 'https://ogabassey.com/swap#faq',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'Q?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'A.',
          },
        },
      ],
    });
  });
});

import { describe, expect, it } from 'vitest';
import { getPublishedProformaPolicyLinks } from './proforma-policy-selection';

describe('getPublishedProformaPolicyLinks', () => {
  it('omits policies with no published content', () => {
    expect(
      getPublishedProformaPolicyLinks(
        { slug: 'example' },
        'https://example.com'
      )
    ).toBeUndefined();
  });

  it('shows only the published proforma policy', () => {
    expect(
      getPublishedProformaPolicyLinks(
        {
          slug: 'example',
          pages: { terms: 'Payment terms.' },
        },
        'https://example.com'
      )
    ).toEqual({ terms: 'https://example.com/terms', returns: undefined });
  });
});

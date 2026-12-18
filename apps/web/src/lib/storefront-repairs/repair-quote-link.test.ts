import { describe, expect, it } from 'vitest';
import { repairQuoteAnchor } from './repair-quote-anchor';
import { buildRepairQuoteFeedLink } from './repair-quote-link';

describe('buildRepairQuoteFeedLink', () => {
  it('normalizes trailing slashes and keeps the public quote anchor stable', () => {
    const quoteId = '1eb44833-04ef-42a6-818e-38263da2bf76';
    const link = buildRepairQuoteFeedLink(
      'https://example.com///',
      'apple-iphone-13',
      quoteId,
      'facebook'
    );

    expect(link).toBe(
      `https://example.com/repairs/apple-iphone-13?utm_source=facebook&utm_medium=feed&utm_campaign=repairs_catalog&quote=${quoteId}#repair-${quoteId}`
    );
  });

  it('encodes a device as one path segment and the fragment as an anchor', () => {
    const quoteId = 'sample/#?%';
    const link = new URL(
      buildRepairQuoteFeedLink(
        'https://example.com',
        'sample/phone',
        quoteId,
        'agent'
      )
    );

    expect(link.pathname).toBe('/repairs/sample%2Fphone');
    expect(link.searchParams.get('utm_source')).toBe('agent');
    expect(link.searchParams.get('quote')).toBe(quoteId);
    expect(decodeURIComponent(link.hash.slice(1))).toBe(
      repairQuoteAnchor(quoteId)
    );
  });
});

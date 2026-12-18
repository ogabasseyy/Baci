import { describe, expect, it } from 'vitest';
import { DocumentPolicyLinksSchema } from './document-policy-links';

describe('DocumentPolicyLinksSchema', () => {
  it('allows a published store to omit both link groups', () => {
    expect(DocumentPolicyLinksSchema.parse({})).toEqual({});
  });

  it('keeps receipt and proforma links separate', () => {
    const links = {
      receiptPolicyLinks: { warranty: 'https://store.example/warranty' },
      proformaPolicyLinks: { terms: 'https://store.example/terms' },
    };
    expect(DocumentPolicyLinksSchema.parse(links)).toEqual(links);
  });

  it.each([
    '/returns',
    'javascript:alert(1)',
    'https://user:secret@store.example/returns',
  ])('omits unsafe policy URL %s without discarding valid links', (url) => {
    const links = DocumentPolicyLinksSchema.parse({
      receiptPolicyLinks: {
        warranty: 'https://store.example/warranty',
        returns: url,
      },
      proformaPolicyLinks: { terms: 'https://store.example/terms' },
    });
    expect(links.receiptPolicyLinks?.returns).toBeUndefined();
    expect(links.receiptPolicyLinks?.warranty).toBe(
      'https://store.example/warranty'
    );
    expect(links.proformaPolicyLinks?.terms).toBe(
      'https://store.example/terms'
    );
  });
});

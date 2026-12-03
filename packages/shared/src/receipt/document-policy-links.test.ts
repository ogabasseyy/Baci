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
});

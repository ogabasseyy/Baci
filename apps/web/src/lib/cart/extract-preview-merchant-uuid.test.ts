import { describe, expect, it } from 'vitest';
import { extractPreviewMerchantUuid } from './extract-preview-merchant-uuid';

describe('extractPreviewMerchantUuid', () => {
  it('extracts a hyphenated UUID from collision-free p-<32hex>-<build> preview subdomains', () => {
    expect(
      extractPreviewMerchantUuid('p-11111111111141118111111111111111-build99')
    ).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('returns null for slug-shaped or malformed preview subdomains', () => {
    expect(extractPreviewMerchantUuid('ogabassey')).toBeNull();
    expect(extractPreviewMerchantUuid('ogabassey--evil')).toBeNull();
    expect(extractPreviewMerchantUuid('p-nothex-build1')).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import {
  isLocalPlaceholderImageSrc,
  PRODUCT_PLACEHOLDER_DATA_URI,
  resolveRenderablePlaceholderSrc,
} from './placeholder-image-data-uri';

describe('placeholder-image-data-uri', () => {
  it('encodes a valid 600x600 SVG data URI', () => {
    expect(PRODUCT_PLACEHOLDER_DATA_URI).toMatch(/^data:image\/svg\+xml,/);
    const decoded = decodeURIComponent(
      PRODUCT_PLACEHOLDER_DATA_URI.replace('data:image/svg+xml,', '')
    );
    expect(decoded).toContain('viewBox="0 0 600 600"');
    expect(decoded).toContain('No image');
  });

  it('detects bare, trimmed, query/hash-suffixed, and absolute /placeholder.svg URLs', () => {
    expect(isLocalPlaceholderImageSrc('/placeholder.svg')).toBe(true);
    expect(isLocalPlaceholderImageSrc(' /placeholder.svg?w=384&q=75 ')).toBe(
      true
    );
    expect(isLocalPlaceholderImageSrc('/placeholder.svg#fallback')).toBe(true);
    expect(
      isLocalPlaceholderImageSrc('https://ogabassey.com/placeholder.svg')
    ).toBe(true);
    expect(
      isLocalPlaceholderImageSrc(
        'https://ogabassey.com/placeholder.svg?w=384&q=75'
      )
    ).toBe(true);
    expect(isLocalPlaceholderImageSrc('/placeholder.png')).toBe(false);
    expect(
      isLocalPlaceholderImageSrc('https://cdn.ogabassey.com/phone.avif')
    ).toBe(false);
    expect(isLocalPlaceholderImageSrc(null)).toBe(false);
  });

  it('resolves relative and absolute /placeholder.svg URLs to the inline data URI and leaves other inputs untouched', () => {
    expect(resolveRenderablePlaceholderSrc('/placeholder.svg')).toBe(
      PRODUCT_PLACEHOLDER_DATA_URI
    );
    expect(resolveRenderablePlaceholderSrc('/placeholder.svg?w=384&q=75')).toBe(
      PRODUCT_PLACEHOLDER_DATA_URI
    );
    expect(
      resolveRenderablePlaceholderSrc(
        'https://ogabassey.com/placeholder.svg?w=384&q=75'
      )
    ).toBe(PRODUCT_PLACEHOLDER_DATA_URI);
    expect(
      resolveRenderablePlaceholderSrc('https://cdn.ogabassey.com/phone.avif')
    ).toBe('https://cdn.ogabassey.com/phone.avif');
  });
});

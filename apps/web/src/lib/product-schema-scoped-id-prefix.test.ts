import { describe, expect, it } from 'vitest';
import { getProductScopedPrefix } from './product-schema-scoped-id-prefix';

describe('getProductScopedPrefix', () => {
  it('uses origin and pathname with a fragment hash when productUrl is provided', () => {
    const productUrl = new URL(
      'https://ogabassey.com/smartphones/iphone-17-pro-max?color=black#specs'
    );

    expect(getProductScopedPrefix(productUrl, 'group-123')).toBe(
      'https://ogabassey.com/smartphones/iphone-17-pro-max#'
    );
  });

  it('falls back to a URI-encoded productGroupId fragment prefix when productUrl is undefined', () => {
    expect(getProductScopedPrefix(undefined, 'group 123/pro#max')).toBe(
      '#group%20123%2Fpro%23max-'
    );
  });
});

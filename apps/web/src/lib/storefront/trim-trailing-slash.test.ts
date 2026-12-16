import { describe, expect, it } from 'vitest';
import { trimTrailingSlash } from './trim-trailing-slash';

describe('trimTrailingSlash', () => {
  it('removes one or more trailing slashes from URLs', () => {
    expect(trimTrailingSlash('https://ogabassey.com///')).toBe(
      'https://ogabassey.com'
    );
    expect(trimTrailingSlash('https://ogabassey.com/swap')).toBe(
      'https://ogabassey.com/swap'
    );
  });
});

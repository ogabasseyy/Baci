import { afterEach, describe, expect, it, vi } from 'vitest';
import { isStorefrontUnpublished } from './storefront-published';

describe('isStorefrontUnpublished', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns true when is_published is strictly false outside development', () => {
    vi.stubEnv('NODE_ENV', 'production');

    expect(isStorefrontUnpublished({ is_published: false })).toBe(true);
  });

  it('returns false in development even when is_published is false', () => {
    vi.stubEnv('NODE_ENV', 'development');

    expect(isStorefrontUnpublished({ is_published: false })).toBe(false);
  });

  it('returns false when is_published is true, null, omitted, or merchant is nullish', () => {
    vi.stubEnv('NODE_ENV', 'production');

    expect(isStorefrontUnpublished({ is_published: true })).toBe(false);
    expect(isStorefrontUnpublished({ is_published: null })).toBe(false);
    expect(isStorefrontUnpublished({})).toBe(false);
    expect(isStorefrontUnpublished(null)).toBe(false);
    expect(isStorefrontUnpublished(undefined)).toBe(false);
  });
});

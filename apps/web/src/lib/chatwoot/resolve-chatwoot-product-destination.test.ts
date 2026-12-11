import { expect, it, vi } from 'vitest';
import { resolveChatwootProductDestination } from './resolve-chatwoot-product-destination';

const storeSlug = 'sample-store';

it.each([
  '/other-store/smartphones/iphone-13',
  '/smartphones/iphone-13',
  '/sample-store/iphone-13',
  '/sample-store/smartphones/apple/iphone-13?arm=pilot',
  '//unexpected.example/iphone-13',
  '/sample-store/smartphones/../iphone-13',
])('refuses a public fallback for an unverified route: %s', (productPath) => {
  expect(
    resolveChatwootProductDestination({ storeSlug, productPath })
      ?.publicOptionsUrl ?? null
  ).toBeNull();
});

it('drops unrecognized query parameters from a verified product route', () => {
  const productPath =
    '/sample-store/smartphones/iphone-13?utm_source=chat&redirect=https://example.test';
  expect(
    resolveChatwootProductDestination({ storeSlug, productPath })
      ?.publicOptionsUrl
  ).toBe('https://usebaci.com/sample-store/smartphones/iphone-13');
});

it('uses the canonical store slug and preserves the product route and permitted query', () => {
  const productPath = '/Sample-Store/smartphones/iphone-13?arm=pilot';
  expect(
    resolveChatwootProductDestination({ storeSlug, productPath })
      ?.publicOptionsUrl ?? null
  ).toBe('https://usebaci.com/sample-store/smartphones/iphone-13?arm=pilot');
});

it('uses the same platform domain as storefront routing for fallback links', async () => {
  vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'platform.example.test');
  vi.resetModules();
  try {
    const { resolveChatwootProductDestination: resolveDestination } =
      await import('./resolve-chatwoot-product-destination');
    const productPath = '/sample-store/smartphones/iphone-13';
    expect(
      resolveDestination({ storeSlug, productPath })?.publicOptionsUrl
    ).toBe(`https://platform.example.test${productPath}`);
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});

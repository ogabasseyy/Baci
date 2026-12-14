import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { getSlugForCustomDomain } from '@/lib/domain-cache-simple';
import { getStorefrontProductCanonicalRedirectResult } from '@/lib/storefront-product-canonical-redirect';
import { resolveCustomDomainContext } from './custom-domain-context';
import { runCustomDomainRouting } from './custom-domain-routing';

vi.mock('@/lib/domain-cache-simple', () => ({
  getSlugForCustomDomain: vi.fn(),
}));
vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/storefront-product-canonical-redirect', () => ({
  getStorefrontProductCanonicalRedirectResult: vi.fn(),
}));
const canonical = vi.mocked(getStorefrontProductCanonicalRedirectResult);
const domain = vi.mocked(getSlugForCustomDomain);
const host = 'ogabassey.com';
const path = '/smartphones/iphone-14';
beforeEach(() => {
  vi.clearAllMocks();
  domain.mockResolvedValue('ogabassey');
  canonical.mockResolvedValue({ kind: 'checked-no-redirect' });
});
it.each([
  path,
  '/laptops/macbook-air',
  '/tablets/ipad',
  '/audio/headphones',
  '/gaming/console',
  '/custom-category/new-gadget',
  '/products/uncategorized-item',
])('overlaps domain and canonical lookups once for %s', async (pathname) => {
  const pending = Promise.withResolvers<string>();
  domain.mockReturnValueOnce(pending.promise);
  const request = new NextRequest(`https://${host}${pathname}`);
  const context = resolveCustomDomainContext(request, host);
  expect(domain).toHaveBeenCalledOnce();
  expect(canonical).toHaveBeenCalledOnce();
  pending.resolve('ogabassey');
  const resolved = await context;
  if (!resolved) throw new Error('Expected a custom domain');
  const response = await runCustomDomainRouting(
    request,
    pathname,
    host,
    'Chrome',
    resolved
  );
  expect(response.status).toBe(200);
  expect(canonical).toHaveBeenCalledOnce();
});
it('retries the usual canonical check after an early lookup rejects', async () => {
  canonical.mockRejectedValueOnce(new Error('temporary lookup failure'));
  const request = new NextRequest(`https://${host}${path}`);
  const context = await resolveCustomDomainContext(request, host);
  if (!context) throw new Error('Expected a custom domain');
  expect(canonical).toHaveBeenCalledOnce();
  const response = await runCustomDomainRouting(
    request,
    path,
    host,
    'Chrome',
    context
  );
  expect(response.status).toBe(200);
  expect(canonical).toHaveBeenCalledTimes(2);
});

it('discards a redirect for a different resolved merchant', async () => {
  domain.mockResolvedValueOnce('other');
  canonical.mockImplementation(async ({ identifier }) =>
    identifier === 'other'
      ? { kind: 'checked-no-redirect' }
      : { kind: 'redirect', redirectPath: '/smartphones/wrong' }
  );
  const request = new NextRequest(`https://${host}${path}`);
  const context = await resolveCustomDomainContext(request, host);
  if (!context) throw new Error('Expected a custom domain');
  const response = await runCustomDomainRouting(
    request,
    path,
    host,
    'Chrome',
    context
  );
  expect(response.status).toBe(200);
  expect(canonical).toHaveBeenLastCalledWith(
    expect.objectContaining({ identifier: 'other' })
  );
});
it.each([
  ['shop.example', path, {}],
  [host, '/cart', {}],
  [host, '/blog/phone-guide', {}],
  [host, '/account/orders', {}],
  [host, '/repairs/status', {}],
  [host, '/compare/phone-vs-tablet', {}],
  [host, '/ogabassey/cart-item', {}],
  [host, '/ogabassey.com/speaker', {}],
  [host, '/audio/brands/sony', {}],
  [host, '/audio/compare', {}],
  [host, '/collections/summer', {}],
  [host, '/product/legacy', {}],
  [host, '/smartphones/compare', {}],
  [host, '/feeds/google-merchant.xml', {}],
  [host, '/feeds/agent-products.jsonl', {}],
  [host, '/feeds/agent-repairs.jsonl', {}],
  [host, '/feeds/facebook.xml', {}],
  [host, '/feeds/custom-feed', {}],
  [host, '/.well-known/ucp', {}],
  [host, '/.well-known/mcp', {}],
  [host, '/.well-known/security.txt', {}],
  [host, '/smartphones/opengraph-image', {}],
  [host, `${path}.md`, {}],
  [host, path, { accept: 'text/markdown' }],
  [host, path, { rsc: '1' }],
  [host, path, { 'next-router-prefetch': '1' }],
] as [
  string,
  string,
  Record<string, string>,
][])('does not start a lookup for %s %s %j', async (hostname, pathname, headers) => {
  await resolveCustomDomainContext(
    new NextRequest(`https://${hostname}${pathname}`, { headers }),
    hostname
  );
  expect(canonical).not.toHaveBeenCalled();
});

it('preserves the original redirect status and query string', async () => {
  const original = `https://${host}/smartphones/old-iphone?utm_source=qa`;
  canonical.mockResolvedValueOnce({ kind: 'redirect', redirectPath: path });
  const request = new NextRequest(original);
  const context = await resolveCustomDomainContext(request, host);
  if (!context) throw new Error('Expected a custom domain');
  const response = await runCustomDomainRouting(
    request,
    request.nextUrl.pathname,
    host,
    'Chrome',
    context
  );
  expect(response.status).toBe(308);
  expect(response.headers.get('location')).toBe(
    `https://${host}${path}?utm_source=qa`
  );
  expect(canonical).toHaveBeenCalledOnce();
});

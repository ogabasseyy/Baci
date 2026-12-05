import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  invalidateReverseDomainCacheForDomain,
  invalidateReverseDomainCacheForSlug,
} from '@/lib/domain-cache-simple';
import { resolveCustomDomainContext } from './custom-domain-context';

const { alias, database, edge } = vi.hoisted(() => ({
  alias: vi.fn(),
  database: vi.fn(),
  edge: vi.fn(),
}));
vi.mock('@vercel/edge-config', () => ({ get: edge }));
vi.mock('@/lib/domain-cache-database', () => ({
  fetchSlugForDomain: database,
  fetchCustomDomain: vi.fn(),
}));
vi.mock('@/lib/slug-alias-cache', () => ({ getCurrentSlugForAlias: alias }));
vi.mock('./merchant-tracing', () => ({ annotateMerchantTrace: vi.fn() }));

const domain = 'fresh-resolver.example.com';
const current = { outcome: 'resolved', value: 'shop' };
function resolve(
  path = '/smartphones/phone',
  init?: ConstructorParameters<typeof NextRequest>[1]
) {
  return resolveCustomDomainContext(
    new NextRequest(`https://${domain}${path}`, init),
    domain
  );
}

describe('custom-domain document routing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    edge.mockResolvedValue(undefined);
    database.mockResolvedValue(current);
    alias.mockResolvedValue(null);
  });
  afterEach(() => {
    vi.useRealTimers();
    invalidateReverseDomainCacheForDomain(domain);
  });

  it.each([
    '/',
    '/smartphones/phone',
    '/products/unknown',
  ])('reuses a confirmed live slug briefly on %s and rechecks older mappings', async (path) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    expect((await resolve(path))?.domainMerchantSlug).toBe('shop');
    vi.advanceTimersByTime(9_999);
    expect((await resolve(path))?.domainMerchantSlug).toBe('shop');
    expect(alias).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    alias.mockResolvedValue('renamed');
    expect((await resolve(path))?.domainMerchantSlug).toBe('renamed');
    expect(alias).toHaveBeenCalledExactlyOnceWith('shop');
    expect(database).toHaveBeenCalledTimes(1);
  });
  it('drops even a recent confirmation immediately on a rename', async () => {
    await resolve();
    invalidateReverseDomainCacheForSlug('shop');
    edge.mockResolvedValue('shop');
    alias.mockResolvedValue('renamed');
    expect((await resolve())?.domainMerchantSlug).toBe('renamed');
  });
  it('still follows a stale Edge Config slug', async () => {
    edge.mockResolvedValue('shop');
    alias.mockResolvedValue('renamed');
    expect((await resolve())?.domainMerchantSlug).toBe('renamed');
    expect(alias).toHaveBeenCalledWith('shop');
  });
  it('discards the proof if a rename overtakes the database read', async () => {
    database.mockImplementationOnce(() => {
      invalidateReverseDomainCacheForSlug('shop');
      return current;
    });
    alias.mockResolvedValue('renamed');
    expect((await resolve())?.domainMerchantSlug).toBe('renamed');
  });
  it.each([
    ['/api/orders', {}],
    ['/auth/confirm', {}],
    ['/smartphones/phone', { method: 'POST' }],
    ['/smartphones/phone', { headers: { rsc: '1' } }],
  ] as const)('preserves alias resolution for other traffic (%s)', async (path, init) => {
    alias.mockResolvedValue('renamed');
    expect((await resolve(path, init))?.domainMerchantSlug).toBe('renamed');
  });
});

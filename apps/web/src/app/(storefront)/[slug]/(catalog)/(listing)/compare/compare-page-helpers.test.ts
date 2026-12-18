import { describe, expect, it } from 'vitest';
import { STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM } from '@/config/storefront-metadata-cache-bots';
import {
  buildCompareCategoryPageProps,
  buildCompareNotFoundMetadata,
  hasActiveCompareCategory,
  hasCompareHubSearchParams,
} from './compare-page-helpers';

describe('hasActiveCompareCategory', () => {
  it('returns true when an active compare category exists', () => {
    expect(
      hasActiveCompareCategory([
        { is_active: true, slug: 'Compare' },
        { is_active: false, slug: 'phones' },
      ])
    ).toBe(true);
  });

  it('ignores inactive compare categories and unrelated slugs', () => {
    expect(
      hasActiveCompareCategory([
        { is_active: false, slug: 'compare' },
        { is_active: true, slug: 'phones' },
      ])
    ).toBe(false);
  });
});

describe('buildCompareCategoryPageProps', () => {
  it('resolves compare category params and preserves searchParams', async () => {
    const searchParams = Promise.resolve({ sort: 'price' });
    const props = buildCompareCategoryPageProps('ogabassey', searchParams);
    await expect(props.params).resolves.toEqual({
      slug: 'ogabassey',
      category: 'compare',
    });
    expect(props.searchParams).toBe(searchParams);
  });
});

describe('hasCompareHubSearchParams', () => {
  it('ignores metadata cache bucket query params', async () => {
    await expect(
      hasCompareHubSearchParams(
        Promise.resolve({
          [STOREFRONT_METADATA_CACHE_BUCKET_QUERY_PARAM]: 'bot',
        })
      )
    ).resolves.toBe(false);
  });

  it('detects user query params', async () => {
    await expect(
      hasCompareHubSearchParams(Promise.resolve({ page: '2' }))
    ).resolves.toBe(true);
  });
});

describe('buildCompareNotFoundMetadata', () => {
  it('returns noindex follow metadata with null alternates', () => {
    const meta = buildCompareNotFoundMetadata();
    expect(meta.alternates).toBeNull();
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.title).toBe('Compare products page not found');
  });
});

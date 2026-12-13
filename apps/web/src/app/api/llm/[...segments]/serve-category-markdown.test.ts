import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';

const getCachedCategoryPageData = vi.fn();
const buildCategoryMarkdown = vi.fn();
const notFoundMarkdownResponse = vi.fn();

vi.mock('@/lib/cached-data', () => ({
  getCachedCategoryPageData,
}));

vi.mock('@/lib/llms-markdown', () => ({
  buildCategoryMarkdown,
  notFoundMarkdownResponse,
}));

const merchant = {
  id: 'm-1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
} as CachedMerchant;

describe('serveCategoryMarkdown', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    notFoundMarkdownResponse.mockImplementation(
      (body: string) => new Response(body, { status: 404 })
    );
  });

  it('returns 404 when category lookup returns null', async () => {
    getCachedCategoryPageData.mockResolvedValue(null);
    const responder = vi.fn();

    const { serveCategoryMarkdown } = await import('./serve-category-markdown');
    const response = await serveCategoryMarkdown(
      merchant,
      'ogabassey',
      'https://ogabassey.com',
      'https://ogabassey.com',
      'phones',
      responder
    );

    expect(response.status).toBe(404);
    expect(notFoundMarkdownResponse).toHaveBeenCalledWith(
      '# Not Found\n\nThe requested page could not be found.\n',
      { noStore: true }
    );
    expect(responder).not.toHaveBeenCalled();
  });

  it('returns 404 when category has an empty products list', async () => {
    getCachedCategoryPageData.mockResolvedValue({
      isCollection: false,
      products: [],
    });
    const responder = vi.fn();

    const { serveCategoryMarkdown } = await import('./serve-category-markdown');
    const response = await serveCategoryMarkdown(
      merchant,
      'ogabassey',
      'https://ogabassey.com',
      'https://ogabassey.com',
      'phones',
      responder
    );

    expect(response.status).toBe(404);
    expect(responder).not.toHaveBeenCalled();
  });

  it('renders markdown with request origin and emits canonical header against merchant canonicalBaseUrl', async () => {
    const categoryData = {
      isCollection: false,
      name: 'Phones',
      products: [{ id: 'p-1', name: 'iPhone 15' }],
    };
    getCachedCategoryPageData.mockResolvedValue(categoryData);
    buildCategoryMarkdown.mockReturnValue('# Phones\n');
    const expectedResponse = new Response('# Phones\n', { status: 200 });
    const responder = vi.fn().mockReturnValue(expectedResponse);

    const { serveCategoryMarkdown } = await import('./serve-category-markdown');
    const response = await serveCategoryMarkdown(
      merchant,
      'ogabassey',
      'https://usebaci.com/ogabassey',
      'https://ogabassey.com',
      'phones',
      responder
    );

    expect(response).toBe(expectedResponse);
    expect(getCachedCategoryPageData).toHaveBeenCalledWith(
      'm-1',
      'phones',
      'ogabassey'
    );
    expect(buildCategoryMarkdown).toHaveBeenCalledWith(
      merchant,
      'https://usebaci.com/ogabassey',
      'phones',
      categoryData
    );
    expect(responder).toHaveBeenCalledWith(
      '# Phones\n',
      'https://ogabassey.com/phones'
    );
  });
});

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  renderStaticCategoryQueryHeadTags,
  shouldEmitStaticCategoryQueryNoindex,
  shouldUseStaticCategoryPaginationSoftNotFound,
  usesSearchParamsFreeCategoryMetadata,
  withStaticCategoryNoindexMeta,
} from './category-static-query-noindex';

describe('category-static-query-noindex', () => {
  it('returns true for filtered query URLs on static OgaBassey tenants', () => {
    expect(
      shouldEmitStaticCategoryQueryNoindex('ogabassey.com', {
        brand: 'Apple',
        sort: 'price-asc',
      })
    ).toBe(true);
    expect(
      shouldEmitStaticCategoryQueryNoindex('ogabassey', {
        graphics: 'rtx-4060',
      })
    ).toBe(true);
  });

  it('exempts curated graphics hubs (trustedGraphics or enabled=false) from query noindex', () => {
    expect(
      shouldEmitStaticCategoryQueryNoindex(
        'ogabassey.com',
        { graphics: ['RTX 4070'], page: '1' },
        { enabled: true, trustedGraphics: true }
      )
    ).toBe(false);
    expect(
      shouldEmitStaticCategoryQueryNoindex(
        'ogabassey.com',
        { graphics: ['RTX 4070'], page: '1' },
        { enabled: false, trustedGraphics: false }
      )
    ).toBe(false);

    const curatedHubHtml = renderToStaticMarkup(
      renderStaticCategoryQueryHeadTags({
        currentPage: 1,
        enabled: false,
        paginatedCategoryUrl:
          'https://ogabassey.com/gaming-laptops/graphics/rtx-4070',
        searchParams: { graphics: ['RTX 4070'], page: '1' },
        slug: 'ogabassey.com',
        trustedGraphics: true,
      })
    );
    expect(curatedHubHtml).toBe('');
  });

  it('emits a self-referencing canonical link for static OgaBassey paginated page 2+ URLs', () => {
    const page2Html = renderToStaticMarkup(
      renderStaticCategoryQueryHeadTags({
        currentPage: 2,
        enabled: true,
        paginatedCategoryUrl: 'https://ogabassey.com/smartphones?page=2',
        searchParams: { page: '2' },
        slug: 'ogabassey.com',
        trustedGraphics: false,
      })
    );
    expect(page2Html).toContain(
      '<link href="https://ogabassey.com/smartphones?page=2" rel="canonical"/>'
    );
    expect(page2Html).not.toContain('noindex');
  });

  it('returns false for clean static OgaBassey category URLs and non-static tenants', () => {
    expect(shouldEmitStaticCategoryQueryNoindex('ogabassey.com', {})).toBe(
      false
    );
    expect(
      shouldEmitStaticCategoryQueryNoindex('ogabassey.com', { page: '2' })
    ).toBe(false);
    expect(
      shouldEmitStaticCategoryQueryNoindex('zorvexa', {
        brand: 'Apple',
      })
    ).toBe(false);
  });

  it('wraps not-found content with a noindex meta tag only when enabled for static OgaBassey tenants', () => {
    const staticHtml = renderToStaticMarkup(
      withStaticCategoryNoindexMeta('ogabassey.com', <p>Missing page</p>, true)
    );
    expect(staticHtml).toContain(
      '<meta content="noindex, follow" name="robots"/>'
    );
    expect(staticHtml).toContain('<p>Missing page</p>');

    const disabledHtml = renderToStaticMarkup(
      withStaticCategoryNoindexMeta('ogabassey.com', <p>Missing page</p>, false)
    );
    expect(disabledHtml).toBe('<p>Missing page</p>');

    const dynamicHtml = renderToStaticMarkup(
      withStaticCategoryNoindexMeta('zorvexa', <p>Missing page</p>, true)
    );
    expect(dynamicHtml).not.toContain('noindex');
    expect(dynamicHtml).toBe('<p>Missing page</p>');
  });

  it('enables pagination soft-not-found only for searchParams-free static PPR listing routes', () => {
    expect(usesSearchParamsFreeCategoryMetadata('ogabassey.com')).toBe(true);
    expect(usesSearchParamsFreeCategoryMetadata('zorvexa')).toBe(false);
    expect(
      shouldUseStaticCategoryPaginationSoftNotFound('ogabassey.com', {
        enabled: true,
        hasSearchParamsFreeMetadata: true,
        trustedGraphics: false,
      })
    ).toBe(true);
    expect(
      shouldUseStaticCategoryPaginationSoftNotFound('ogabassey.com', {
        enabled: true,
        hasSearchParamsFreeMetadata: false,
        trustedGraphics: false,
      })
    ).toBe(false);
    expect(
      shouldUseStaticCategoryPaginationSoftNotFound('ogabassey', {
        enabled: true,
      })
    ).toBe(true);
    expect(
      shouldUseStaticCategoryPaginationSoftNotFound('ogabassey.com', {
        enabled: false,
      })
    ).toBe(false);
    expect(
      shouldUseStaticCategoryPaginationSoftNotFound('ogabassey.com', {
        enabled: true,
        trustedGraphics: true,
      })
    ).toBe(false);
    expect(
      shouldUseStaticCategoryPaginationSoftNotFound('zorvexa', {
        enabled: true,
        trustedGraphics: false,
      })
    ).toBe(false);
  });
});

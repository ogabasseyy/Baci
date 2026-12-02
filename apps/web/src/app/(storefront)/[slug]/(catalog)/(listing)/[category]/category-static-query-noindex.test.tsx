import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  shouldEmitStaticCategoryQueryNoindex,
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

  it('wraps not-found content with a noindex meta tag only for static OgaBassey tenants', () => {
    const staticHtml = renderToStaticMarkup(
      withStaticCategoryNoindexMeta('ogabassey.com', <p>Missing page</p>)
    );
    expect(staticHtml).toContain(
      '<meta content="noindex, follow" name="robots"/>'
    );
    expect(staticHtml).toContain('<p>Missing page</p>');

    const dynamicHtml = renderToStaticMarkup(
      withStaticCategoryNoindexMeta('zorvexa', <p>Missing page</p>)
    );
    expect(dynamicHtml).not.toContain('noindex');
    expect(dynamicHtml).toBe('<p>Missing page</p>');
  });
});

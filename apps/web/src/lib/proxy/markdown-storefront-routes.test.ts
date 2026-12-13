import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import {
  isStorefrontMarkdownNegotiablePath,
  STOREFRONT_HTML_ONLY_BLOG_SUBROUTES,
  STOREFRONT_HTML_ONLY_CATEGORY_SUBROUTES,
  STOREFRONT_HTML_ONLY_ROOT_SEGMENTS,
  STOREFRONT_STATIC_MARKDOWN_SEGMENTS,
} from './markdown-negotiation';

// The app download UI is Ogabassey-specific. Other merchants can still
// serve a category named app, with product URLs below it.
const categoryFallbackRoots = new Set(['app']);
for (const root of categoryFallbackRoots) {
  it.each([
    `/${root}`,
    `/${root}.md`,
    `/${root}/item`,
    `/${root}/item.md`,
  ])('preserves merchant catalog negotiation for %s', (path) => {
    expect(isStorefrontMarkdownNegotiablePath(path)).toBe(true);
  });
}

it('exhaustively classifies every static route folder under apps/web/src/app/(storefront)/[slug]', () => {
  const storefrontRoot = join(
    dirname(fileURLToPath(import.meta.url)),
    '../../app/(storefront)/[slug]'
  );
  const staticFirstSegments = new Set<string>();
  const staticBlogSubroutes = new Set<string>();
  const staticCategorySubroutes = new Set<string>();

  function collectRoutes(dir: string, urlSegments: string[]) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      const nextDir = join(dir, name);
      if (name.startsWith('(') && name.endsWith(')')) {
        collectRoutes(nextDir, urlSegments);
        continue;
      }
      const nextSegments = [...urlSegments, name];
      if (nextSegments.length === 1 && !name.startsWith('[')) {
        staticFirstSegments.add(name.toLowerCase());
      } else if (
        nextSegments.length === 2 &&
        nextSegments[0] === 'blog' &&
        !name.startsWith('[')
      ) {
        staticBlogSubroutes.add(name.toLowerCase());
      } else if (
        nextSegments.length === 2 &&
        nextSegments[0] === '[category]' &&
        !name.startsWith('[')
      ) {
        // /:category/catalog/pages is internal. The parent directory has
        // no page of its own, so /:category/catalog remains a product URL.
        if (name === 'catalog') {
          expect(readdirSync(nextDir)).not.toContainEqual(
            expect.stringMatching(/^(?:page|route)\.[jt]sx?$/)
          );
        } else {
          staticCategorySubroutes.add(name.toLowerCase());
        }
      }
      collectRoutes(nextDir, nextSegments);
    }
  }

  collectRoutes(storefrontRoot, []);

  const unclassifiedRoot = [...staticFirstSegments].filter(
    (segment) =>
      segment !== 'products' &&
      !categoryFallbackRoots.has(segment) &&
      !STOREFRONT_STATIC_MARKDOWN_SEGMENTS.has(segment) &&
      !STOREFRONT_HTML_ONLY_ROOT_SEGMENTS.has(segment)
  );
  expect(unclassifiedRoot).toEqual([]);

  const unclassifiedBlog = [...staticBlogSubroutes].filter(
    (segment) => !STOREFRONT_HTML_ONLY_BLOG_SUBROUTES.has(segment)
  );
  expect(unclassifiedBlog).toEqual([]);

  const unclassifiedCategory = [...staticCategorySubroutes].filter(
    (segment) => !STOREFRONT_HTML_ONLY_CATEGORY_SUBROUTES.has(segment)
  );
  expect(unclassifiedCategory).toEqual([]);

  for (const segment of staticFirstSegments) {
    if (STOREFRONT_HTML_ONLY_ROOT_SEGMENTS.has(segment)) {
      expect(
        isStorefrontMarkdownNegotiablePath(`/${segment}`),
        `/${segment} must remain HTML-only`
      ).toBe(false);
      expect(
        isStorefrontMarkdownNegotiablePath(`/${segment}/item`),
        `/${segment}/item must remain HTML-only`
      ).toBe(false);
    }
  }
  for (const subroute of staticBlogSubroutes) {
    expect(
      isStorefrontMarkdownNegotiablePath(`/blog/${subroute}`),
      `/blog/${subroute} must remain HTML-only`
    ).toBe(false);
  }
});

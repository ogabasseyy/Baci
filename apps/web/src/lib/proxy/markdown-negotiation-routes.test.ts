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

  // The utility page falls back to the merchant's category on other templates.
  // The proxy has no resolved template, so it must preserve category negotiation.
  expect(staticFirstSegments.has('business')).toBe(true);
  for (const path of [
    '/business',
    '/business.md',
    '/business/item',
    '/business/item.md',
  ]) {
    expect(isStorefrontMarkdownNegotiablePath(path), path).toBe(true);
  }

  // Only /r/<handle> is a referral. /r itself may still be a category.
  expect(isStorefrontMarkdownNegotiablePath('/r')).toBe(true);
  expect(isStorefrontMarkdownNegotiablePath('/r.md')).toBe(true);
  expect(isStorefrontMarkdownNegotiablePath('/r/ada')).toBe(false);
  expect(isStorefrontMarkdownNegotiablePath('/r/ada.md')).toBe(false);

  const unclassifiedRoot = [...staticFirstSegments].filter(
    (segment) =>
      segment !== 'products' &&
      segment !== 'business' &&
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

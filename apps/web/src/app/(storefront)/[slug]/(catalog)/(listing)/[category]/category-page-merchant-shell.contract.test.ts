import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const WEB_SRC_ROOT = resolve(TEST_DIR, '../../../../../..');

const CATEGORY_SHELL_DESCENDANT_ENTRYPOINTS = [
  'components/storefront/ogabassey/providers/v2-comparison-scope.tsx',
  'components/storefront/ogabassey/pages/category-page.tsx',
  'components/storefront/ogabassey/seo/category-hub-sections.tsx',
];

const AUDITED_MERCHANT_READERS = new Set([
  'components/storefront/ogabassey/pages/category-page.tsx',
  'components/storefront/ogabassey/components/ProductCard.tsx',
  'components/storefront/ogabassey/components/CategoryRecentCarousel.tsx',
]);

const DROPPED_MERCHANT_FIELDS_PATTERN =
  /\b(?:is_published|template_id|brand_colors|feature_settings|custom_domain|navigationCategories|hero_slides|mobile_hero_slides|about_page|faq_items|published_config)\b/;

function resolveLocalImport(
  fromFile: string,
  specifier: string
): string | null {
  const basePath = specifier.startsWith('@/')
    ? join(WEB_SRC_ROOT, specifier.slice(2))
    : specifier.startsWith('./') || specifier.startsWith('../')
      ? resolve(dirname(fromFile), specifier)
      : null;
  if (!basePath) return null;

  for (const candidate of [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    join(basePath, 'index.ts'),
    join(basePath, 'index.tsx'),
  ]) {
    if (existsSync(candidate) && candidate.startsWith(WEB_SRC_ROOT)) {
      return candidate;
    }
  }
  return null;
}

function collectCategoryShellRuntimeFiles(): string[] {
  const visited = new Set<string>();
  const queue = CATEGORY_SHELL_DESCENDANT_ENTRYPOINTS.map((relPath) =>
    join(WEB_SRC_ROOT, relPath)
  );
  const importRegex = /from\s+['"]([^'"]+)['"]/g;

  while (queue.length > 0) {
    const file = queue.pop();
    if (!file || visited.has(file)) continue;
    visited.add(file);

    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(importRegex)) {
      const specifier = match[1];
      if (!specifier || specifier.startsWith('@/hooks/')) continue;
      const target = resolveLocalImport(file, specifier);
      if (target && !visited.has(target)) {
        queue.push(target);
      }
    }
  }

  return [...visited].sort();
}

describe('CategoryPageMerchantShell descendant contract', () => {
  it('ensures runtime descendants inside the shell read only basePath/slug without dropped fields', () => {
    const runtimeFiles = collectCategoryShellRuntimeFiles();
    expect(runtimeFiles.length).toBeGreaterThanOrEqual(15);

    const discoveredReaders = new Set<string>();

    for (const file of runtimeFiles) {
      const relPath = file.slice(WEB_SRC_ROOT.length + 1);
      const source = readFileSync(file, 'utf8');

      if (/useMerchant(?:Safe)?\b/.test(source)) {
        discoveredReaders.add(relPath);
        expect(source).not.toMatch(DROPPED_MERCHANT_FIELDS_PATTERN);
        expect(source).not.toMatch(
          /useMerchant(?:Safe)?\([^)]*\)\s*(?:\?\.)?\s*\.\s*loading\b/
        );
      }
    }

    expect(discoveredReaders).toEqual(AUDITED_MERCHANT_READERS);
  });
});

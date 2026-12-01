import { existsSync, readFileSync, statSync } from 'node:fs';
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

const MERCHANT_HOOK_DEFINITIONS = new Set([
  'hooks/use-merchant-client.tsx',
  'hooks/merchant/use-merchant.ts',
  'hooks/merchant/merchant-context.ts',
]);

const AUDITED_MERCHANT_READERS = new Set([
  'components/storefront/ogabassey/pages/category-page.tsx',
  'components/storefront/ogabassey/components/ProductCard.tsx',
  'components/storefront/ogabassey/components/CategoryRecentCarousel.tsx',
]);

const DROPPED_MERCHANT_FIELDS_PATTERN =
  /\b(?:is_published|template_id|brand_colors|feature_settings|custom_domain|navigationCategories|hero_slides|mobile_hero_slides|about_page|faq_items|published_config)\b/;

const MERCHANT_HOOK_BINDING_PATTERN =
  /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*useMerchant(?:Safe)?\b/g;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function expectNoDisallowedMerchantReads(source: string) {
  expect(source).not.toMatch(DROPPED_MERCHANT_FIELDS_PATTERN);
  expect(source).not.toMatch(
    /useMerchant(?:Safe)?\([^)]*\)\s*(?:\?\.|\.)\s*loading\b/
  );
  expect(source).not.toMatch(
    /\{[^}]*\bloading\b[^}]*\}\s*=\s*useMerchant(?:Safe)?\b/
  );

  const boundVars = new Set(['merchant', 'merchantContext', 'ctx']);
  for (const match of source.matchAll(MERCHANT_HOOK_BINDING_PATTERN)) {
    if (match[1]) boundVars.add(match[1]);
  }
  const varsAlternation = [...boundVars].map(escapeRegex).join('|');
  expect(source).not.toMatch(
    new RegExp(`\\b(?:${varsAlternation})\\s*(?:\\?\\.|\\.)\\s*loading\\b`)
  );
  expect(source).not.toMatch(
    new RegExp(
      `\\{[^}]*\\bloading\\b[^}]*\\}\\s*=\\s*(?:${varsAlternation})\\b`
    )
  );
}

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
    if (
      existsSync(candidate) &&
      statSync(candidate).isFile() &&
      candidate.startsWith(WEB_SRC_ROOT)
    ) {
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
  const importFromRegex =
    /(?:^|\n)\s*(?:import|export)\s+(type\b)?[^;]*?\bfrom\s+['"]([^'"]+)['"]/g;

  while (queue.length > 0) {
    const file = queue.pop();
    if (!file || visited.has(file)) continue;
    visited.add(file);

    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(importFromRegex)) {
      const isTypeOnly = Boolean(match[1]);
      const specifier = match[2];
      if (isTypeOnly || !specifier) continue;
      const target = resolveLocalImport(file, specifier);
      if (target && !visited.has(target)) {
        queue.push(target);
      }
    }
  }

  return [...visited].sort();
}

describe('CategoryPageMerchantShell descendant contract', () => {
  it('traces components and hooks inside the shell and forbids dropped-field or loading reads', () => {
    const runtimeFiles = collectCategoryShellRuntimeFiles();
    const relPaths = runtimeFiles.map((file) =>
      file.slice(WEB_SRC_ROOT.length + 1).replace(/\\/g, '/')
    );

    expect(runtimeFiles.length).toBeGreaterThanOrEqual(20);
    expect(relPaths).toContain('hooks/cart/cart-context.tsx');
    expect(relPaths).toContain('hooks/use-merchant-client.tsx');

    const discoveredReaders = new Set<string>();

    for (const file of runtimeFiles) {
      const relPath = file.slice(WEB_SRC_ROOT.length + 1).replace(/\\/g, '/');
      const source = readFileSync(file, 'utf8');

      expect(source).not.toMatch(/\buseMerchantFeatures\b/);

      if (
        !MERCHANT_HOOK_DEFINITIONS.has(relPath) &&
        /\b(?:useMerchant(?:Safe)?|useCurrency)\b/.test(source)
      ) {
        discoveredReaders.add(relPath);
        expectNoDisallowedMerchantReads(source);
      }
    }

    expect(discoveredReaders).toEqual(AUDITED_MERCHANT_READERS);
  });

  it('rejects both dot and optional-chain loading reads plus destructured loading', () => {
    for (const badSource of [
      'const x = merchantContext.loading;',
      'const x = merchantContext?.loading;',
      'const x = merchant?.loading;',
      'const x = useMerchantSafe()?.loading;',
      'const x = useMerchant().loading;',
      'const { loading } = useMerchantSafe() ?? {};',
      'const m = useMerchantSafe(); const { loading } = m ?? {};',
      'const m = useMerchantSafe(); const x = m?.loading;',
      'const merchantContext = useMerchantSafe(); const { loading } = merchantContext ?? {};',
      'const flag = merchant?.feature_settings?.blog_enabled;',
    ]) {
      expect(() => expectNoDisallowedMerchantReads(badSource)).toThrow();
    }

    expect(() =>
      expectNoDisallowedMerchantReads(
        'const basePath = useMerchantSafe()?.basePath ?? "";'
      )
    ).not.toThrow();
  });
});

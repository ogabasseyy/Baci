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

function stripJsComments(source: string): string {
  return source.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|("(?:\\.|[^"])*"|'(?:\\.|[^'])*'|`(?:\\.|[^`])*`)/g,
    (_match, quoted: string | undefined) => quoted ?? ''
  );
}

function isOnlyInlineTypeSpecifiers(clause: string): boolean {
  const trimmed = clause.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return false;
  const specifiers = trimmed
    .slice(1, -1)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return (
    specifiers.length > 0 && specifiers.every((part) => /^type\b/.test(part))
  );
}

function extractRuntimeModuleSpecifiers(source: string): string[] {
  const clean = stripJsComments(source);
  const specifiers: string[] = [];

  for (const match of clean.matchAll(
    /(?:^|[;\n}])\s*import\s+['"]([^'"]+)['"]/g
  )) {
    if (match[1]) specifiers.push(match[1]);
  }

  for (const match of clean.matchAll(
    /(?:^|[;\n}])\s*(?:import|export)\s+(type\b)?([^;]*?)\bfrom\s*['"]([^'"]+)['"]/g
  )) {
    const isTypeKeyword = Boolean(match[1]);
    const clause = match[2] ?? '';
    const target = match[3];
    if (isTypeKeyword || isOnlyInlineTypeSpecifiers(clause) || !target) {
      continue;
    }
    specifiers.push(target);
  }

  for (const match of clean.matchAll(
    /(?:(?<![.\w$])import|(?<![.\w$])require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g
  )) {
    const target = match[1];
    const start = match.index ?? 0;
    const after = clean.slice(start + match[0].length);
    const stmtStart = Math.max(
      clean.lastIndexOf('\n', start),
      clean.lastIndexOf(';', start),
      clean.lastIndexOf('{', start)
    );
    const stmtPrefix = clean.slice(stmtStart + 1, start);
    const isImportTypeRef =
      match[0].startsWith('import') &&
      (/^\s*\.\s*(?!(?:then|catch|finally)\s*\()[A-Za-z_$]/.test(after) ||
        /\btype\s+[A-Za-z_$][\w$]*(?:\s*<[^>=]*>)?\s*=\s*$/.test(stmtPrefix));
    if (target && !isImportTypeRef) specifiers.push(target);
  }

  return specifiers;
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

  while (queue.length > 0) {
    const file = queue.pop();
    if (!file || visited.has(file)) continue;
    visited.add(file);

    const source = readFileSync(file, 'utf8');
    for (const specifier of extractRuntimeModuleSpecifiers(source)) {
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

  it('extracts side-effect, export-all, dynamic import, and require edges while skipping type-only edges', () => {
    const specifiers = extractRuntimeModuleSpecifiers(
      [
        "import './side-effect';",
        "export * from './export-all';",
        "export { value } from './named-reexport';",
        "import type { Foo } from './type-only-import';",
        "import { type Bar } from './inline-type-only-import';",
        "export type { Baz } from './type-only-export';",
        "type Product = import('../types').Product;",
        "const typedArg = (x: import('../types').Meta) => x;",
        "const lazy = import('./dynamic-mod');",
        "const lazyTypes = import('../types');",
        "const cjs = require('./cjs-mod');",
      ].join('\n')
    );

    expect(specifiers).toEqual([
      './side-effect',
      './export-all',
      './named-reexport',
      './dynamic-mod',
      '../types',
      './cjs-mod',
    ]);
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

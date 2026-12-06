// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { expect, it } from 'vitest';

it('loads cart styles with the drawer before rendering its controls', async () => {
  const routeLayout = readFileSync(
    new URL('./[slug]/layout.tsx', import.meta.url),
    'utf8'
  );
  expect(routeLayout).not.toContain(
    "import '@/app/(storefront)/storefront-cart-drawer.css'"
  );
  const drawer = readFileSync(
    new URL(
      '../../components/storefront/ogabassey/components/CartSidebar.tsx',
      import.meta.url
    ),
    'utf8'
  );
  expect(drawer).toContain(
    "import '@/app/(storefront)/storefront-cart-drawer.css'"
  );
  expect(drawer).toContain('className="ogab-cart-drawer z-80"');

  const stylesheet = fileURLToPath(
    new URL('./storefront-cart-drawer.css', import.meta.url)
  );
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const result = await postcss([tailwind({ base: root })]).process(
    readFileSync(stylesheet, 'utf8'),
    { from: stylesheet }
  );
  const css = postcss.parse(result.css);
  expect(result.css).toContain('--theme-radius-xl: calc(var(--radius) + 4px)');
  for (const selector of [
    '.bg-red-600',
    '.bg-store-primary',
    '.rounded-xl',
    '.shadow-lg',
    '.z-80',
    '.max-h-\\[90dvh\\]',
    '.bg-\\[var\\(--store-surface\\,var\\(--store-background\\)\\)\\]',
    '.file\\:mr-4',
    '.size-12',
    '.tabular-nums',
    '.size-7',
    '.has-disabled\\:opacity-50',
  ]) {
    const rules: string[] = [];
    css.walkRules(selector, (rule) => {
      rules.push(rule.toString());
    });
    expect(rules.join('\n'), selector).not.toBe('');
  }
});

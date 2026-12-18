// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { expect, it } from 'vitest';

it('compiles a focused cart stylesheet smaller than storefront-full.css', async () => {
  const from = fileURLToPath(new URL('./storefront-cart.css', import.meta.url));
  const result = await postcss([tailwind({ optimize: true })]).process(
    await readFile(from, 'utf8'),
    { from, map: false }
  );
  expect(result.css.length).toBeLessThan(130_000);
  // Keep the manual cookie settings reachable above fixed mobile actions.
  expect(result.css).toContain('.pb-24{');
  expect(result.css).toContain('.md\\:pb-2{');
  expect(result.css).toContain('.bg-store-primary');
  expect(result.css).toContain('.bg-rose-50');
  expect(result.css).toContain('.animate-pulse');
  expect(result.css).toContain('.min-h-screen');
  expect(result.css).toContain('.bottom-\\[90\\%\\]');
  expect(result.css).toContain('.focus\\:ring-store-primary\\/15');
  expect(result.css).toContain('.bg-black\\/80');
  expect(result.css).toContain('.inset-0');
  expect(result.css).toContain('slide-out-to-top');
  expect(result.css).toContain('slide-in-from-right');
  expect(result.css).toContain('.has-disabled\\:opacity-50');
  // Cart handoff, account-link, negotiation dialog, and POD-split surfaces
  expect(result.css).toContain('.max-w-xl');
  expect(result.css).toContain('.bg-amber-100');
  expect(result.css).toContain('.shadow-2xl');
  expect(result.css).toContain('.bg-store-secondary\\/80');
  expect(result.css).toContain('.border-store-primary\\/30');
  expect(result.css).toContain('.text-store-background-text\\/75');
  expect(result.css).toContain('.border-store-border');
  expect(result.css).toContain('.text-store-secondary-text');

  const commerceLayout = await readFile(
    new URL('./[slug]/(commerce)/layout.tsx', import.meta.url),
    'utf8'
  );
  expect(commerceLayout).not.toContain('storefront-full.css');

  const cartLayout = await readFile(
    new URL('./[slug]/(commerce)/cart/layout.tsx', import.meta.url),
    'utf8'
  );
  expect(cartLayout).toContain('storefront-cart.css');
}, 20_000);

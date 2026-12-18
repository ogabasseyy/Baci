// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { expect, it } from 'vitest';

it('compiles a focused checkout stylesheet smaller than storefront-full.css', async () => {
  const from = fileURLToPath(
    new URL('./storefront-checkout.css', import.meta.url)
  );
  const result = await postcss([tailwind({ optimize: true })]).process(
    await readFile(from, 'utf8'),
    { from, map: false }
  );
  expect(result.css.length).toBeLessThan(150_000);
  // Keep the manual cookie settings reachable above fixed mobile actions.
  expect(result.css).toContain('.pb-24{');
  expect(result.css).toContain('.md\\:pb-2{');
  expect(result.css).toContain('.bg-store-primary');
  expect(result.css).toContain('.bg-popover');
  expect(result.css).toContain('.rounded-2xl');
  expect(result.css).toContain('.grid-cols-1');
  expect(result.css).toContain('.wrap-anywhere');
  expect(result.css).toContain('.via-gray-800');
  expect(result.css).toContain('.has-disabled\\:opacity-50');
  expect(result.css).toContain('.focus\\:ring-store-primary\\/15');
  expect(result.css).toContain('.tracking-widest');
  expect(result.css).toContain('.my-6');
  expect(result.css).toContain('[cmdk-group-heading]');
  expect(result.css).toContain('[data-cmdk-input-wrapper]');
  expect(result.css).toContain('.bg-black\\/80');
  expect(result.css).toContain('.inset-0');
  expect(result.css).toContain('zoom-in-95');
  expect(result.css).toContain('slide-in-from-right');
  expect(result.css).toContain('slide-in-from-top-2');
  // Checkout subroutes: checkout/success, checkout/bnpl, checkout/crypto
  expect(result.css).toContain('.bg-linear-to-b');
  expect(result.css).toContain('.border-amber-100');
  expect(result.css).toContain('.md\\:text-4xl');
  expect(result.css).toContain('.border-t-transparent');
  expect(result.css).toContain('.motion-safe\\:animate-spin');
  expect(result.css).toContain('.bg-emerald-100');
  expect(result.css).toContain('.bg-white\\/20');
  // Deferred footer chat launcher and holiday link utilities
  expect(result.css).toContain('.drop-shadow-xs');
  expect(result.css).toContain('.right-full');
  expect(result.css).toContain('.-translate-y-1\\/2');
  expect(result.css).toContain('.md\\:size-8');
  expect(result.css).toContain('.bottom-\\[90\\%\\]');

  const checkoutLayout = await readFile(
    new URL('./[slug]/(commerce)/checkout/layout.tsx', import.meta.url),
    'utf8'
  );
  expect(checkoutLayout).toContain('storefront-checkout.css');
}, 20_000);

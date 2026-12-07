// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

describe('storefront route-scoped swap CSS', () => {
  it('compiles swap styles under 60 KB without unrelated repair-booking wizard utilities', async () => {
    const from = fileURLToPath(
      new URL('./storefront-swap.css', import.meta.url)
    );
    const result = await postcss([tailwind({ optimize: true })]).process(
      await readFile(from, 'utf8'),
      { from, map: false }
    );
    expect(result.css.length).toBeLessThan(60_000);
    for (const selector of [
      '.items-center',
      '.flex-col',
      '.bg-store-primary',
      '.min-h-\\[200px\\]',
      '.min-h-\\[900px\\]',
      '.sr-only',
    ]) {
      expect(result.css).toContain(selector);
    }
    expect(result.css).not.toContain('.min-h-\\[100px\\]');
    expect(result.css).not.toContain(`.${['border', '14'].join('-')}`);
  }, 20_000);
});

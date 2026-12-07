// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

describe('storefront route-scoped repairs index CSS', () => {
  it('compiles repairs index styles under 65 KB without repair-booking wizard utilities', async () => {
    const from = fileURLToPath(
      new URL('./storefront-repairs.css', import.meta.url)
    );
    const result = await postcss([tailwind({ optimize: true })]).process(
      await readFile(from, 'utf8'),
      { from, map: false }
    );
    expect(result.css.length).toBeLessThan(65_000);
    for (const selector of [
      '.min-h-screen',
      '.items-center',
      '.flex-col',
      '.bg-store-primary',
      '.min-h-\\[200px\\]',
      '.min-h-\\[900px\\]',
      '.rounded-3xl',
    ]) {
      expect(result.css).toContain(selector);
    }
    expect(result.css).not.toContain('.min-h-\\[100px\\]');
    expect(result.css).not.toContain(`.${['border', '14'].join('-')}`);
  }, 20_000);
});

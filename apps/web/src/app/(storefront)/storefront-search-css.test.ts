// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

describe('storefront route-scoped search CSS', () => {
  it('compiles search styles under 90 KB without category carousel or utility modal bloat', async () => {
    const from = fileURLToPath(
      new URL('./storefront-search.css', import.meta.url)
    );
    const result = await postcss([tailwind({ optimize: true })]).process(
      await readFile(from, 'utf8'),
      { from, map: false }
    );
    expect(result.css.length).toBeLessThan(90_000);
    for (const selector of [
      '.grid-cols-2',
      '.items-center',
      '.flex-col',
      '.min-h-\\[200px\\]',
      '.min-h-\\[900px\\]',
      '.bg-store-primary',
      '.aspect-square',
      '.line-clamp-2',
      '.min-h-11',
      '.w-screen',
      '.h-full',
      '.w-full',
      '.min-h-6',
      '.min-w-6',
      '.max-h-\\[400px\\]',
      '.-translate-y-1\\/2',
      '.max-h-\\[90dvh\\]',
      '.tracking-\\[0\\.12em\\]',
      '.max-w-\\[70\\%\\]',
      '.rounded-tl-none',
      '.max-w-\\[85\\%\\]',
      '.tracking-widest',
      '.slide-in-from-bottom-2',
      '.file\\:mr-4',
    ]) {
      expect(result.css).toContain(selector);
    }
    expect(result.css).not.toContain('.slide-in-from-top-1');
    expect(result.css).not.toContain(`.${['border', '14'].join('-')}`);
  }, 20_000);
});

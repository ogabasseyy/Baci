// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

describe('storefront-home.css compiled sources', () => {
  it('emits utilities for search autocomplete popup, empty mobile hero, checkout modal, and cart assurance', async () => {
    const from = fileURLToPath(
      new URL('./storefront-home.css', import.meta.url)
    );
    const result = await postcss([tailwind({ optimize: true })]).process(
      await readFile(from, 'utf8'),
      { from, map: false }
    );

    expect(result.css.length).toBeLessThan(125_000);
    expect(result.css).toContain('.max-h-\\[400px\\]');
    expect(result.css).toContain('.-translate-y-1\\/2');
    expect(result.css).toContain('.w-\\[46\\%\\]');
    expect(result.css).toContain('.max-h-\\[90dvh\\]');
    expect(result.css).toContain('.tracking-\\[0\\.12em\\]');
    expect(result.css).toContain('.max-w-\\[70\\%\\]');
    expect(result.css).not.toContain(`.${['border', '14'].join('-')}`);
  }, 20_000);
});

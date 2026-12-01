// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import postcss, { type Root } from 'postcss';
import { beforeAll, describe, expect, it } from 'vitest';

const directory = dirname(fileURLToPath(import.meta.url));
let compiled: Root;

beforeAll(async () => {
  const from = join(directory, 'storefront-blog.css');
  const result = await postcss([tailwind({ optimize: true })]).process(
    await readFile(from, 'utf8'),
    { from, map: false }
  );
  compiled = postcss.parse(result.css);
}, 30_000);

describe('published blog typography', () => {
  it('keeps underlined article links on the readable foreground token', () => {
    const colors: string[] = [];
    compiled.walkRules((rule) => {
      if (rule.selector === '.prose-baci a') {
        rule.walkDecls('color', (decl) => {
          colors.push(decl.value);
        });
      }
    });
    expect(colors).toContain('hsl(var(--foreground))');
  });

  it.each([
    'body',
    'headings',
    'bold',
    'quotes',
    'captions',
    'links',
  ])('binds %s to resolved theme tokens without requiring a dark class', (part) => {
    const values: string[] = [];
    compiled.walkRules((rule) => {
      if (rule.selector === '.prose-baci') {
        rule.walkDecls(`--tw-prose-${part}`, (decl) => {
          values.push(decl.value);
        });
      }
    });
    expect(values.some((value) => value.includes('var(--'))).toBe(true);
  });

  it('emits BlogPostCard geometry and stretched-link utilities in storefront-blog.css', () => {
    const selectors = new Set<string>();
    compiled.walkRules((rule) => {
      selectors.add(rule.selector);
    });

    for (const selector of ['.h-64', '.h-full', '.w-full', '.object-cover']) {
      expect(selectors.has(selector)).toBe(true);
    }
    expect(
      Array.from(selectors).some((selector) =>
        selector.includes('after\\:absolute')
      )
    ).toBe(true);
  });
});

describe('blog sheets compiled in layout order', () => {
  it('emits Badge/Card utilities exactly once across blog + blog-post', async () => {
    const compile = async (name: string) => {
      const from = join(directory, name);
      const result = await postcss([tailwind({ optimize: true })]).process(
        await readFile(from, 'utf8'),
        { from, map: false }
      );
      return result.css;
    };
    // Layout order: [postSlug]/layout.tsx imports blog.css, then
    // blog-post.css. The delta sheet relies on the listing sheet for
    // Badge/Card utilities, so combined output must carry them once.
    const combined = postcss.parse(
      (await compile('storefront-blog.css')) +
        (await compile('storefront-blog-post.css'))
    );
    for (const selector of [
      '.bg-card',
      '.text-card-foreground',
      '.ring-offset-background',
      // Renderer-only utilities from the delta sheet (blog-code-block).
      '.bg-slate-950',
      '.text-slate-50',
    ]) {
      let count = 0;
      combined.walkRules((rule) => {
        if (rule.selector === selector) {
          count += 1;
        }
      });
      expect(count).toBe(1);
    }
  }, 30_000);

  it('emits footer layout and 24x24px touch-target utilities on blog routes', () => {
    const expectedRules: [RegExp, string[]][] = [
      [
        /^\.min-h-6$/,
        ['min-height:1.5rem', 'min-height:calc(var(--spacing)*6)'],
      ],
      [/^\.min-w-6$/, ['min-width:1.5rem', 'min-width:calc(var(--spacing)*6)']],
      [
        /^\.leading-6$/,
        ['line-height:1.5rem', 'line-height:calc(var(--spacing)*6)'],
      ],
      [/space-y-2/, ['calc(var(--spacing)*2)']],
      [
        /^\.lg\\:grid-cols-4$/,
        ['grid-template-columns:repeat(4,minmax(0,1fr))'],
      ],
      [/^\.min-h-\\\[900px\\\]$/, ['min-height:900px']],
    ];

    expect(compiled.toString().replace(/\s+/g, '')).toContain(
      '--spacing:.25rem'
    );

    for (const [selectorPattern, expectedDecls] of expectedRules) {
      const ruleBodies: string[] = [];
      compiled.walkRules((rule) => {
        if (selectorPattern.test(rule.selector)) {
          ruleBodies.push(rule.toString());
        }
      });
      const joined = ruleBodies.join('\n');
      const normalized = joined.replace(/\s+/g, '');
      expect(joined, selectorPattern.source).not.toBe('');
      expect(
        expectedDecls.some((decl) => normalized.includes(decl)),
        `${selectorPattern.source} should match one of ${expectedDecls.join(', ')} in ${joined}`
      ).toBe(true);
    }
  });

  it('emits utilities for blog shell overlays, autocomplete popup, loading boundary, and post additive sources', async () => {
    const blogCssText = compiled.toString();
    expect(blogCssText).toContain('.max-h-\\[400px\\]');
    expect(blogCssText).toContain('.-translate-y-1\\/2');
    expect(blogCssText).toContain('.max-h-\\[90dvh\\]');
    expect(blogCssText).toContain('.tracking-\\[0\\.12em\\]');
    expect(blogCssText).toContain('.max-w-\\[70\\%\\]');
    expect(blogCssText).toContain('.w-screen');
    expect(blogCssText).toContain('.z-70');
    expect(blogCssText).toContain('.max-w-\\[calc\\(100\\%-2rem\\)\\]');
    expect(blogCssText).toContain('.min-h-\\[900px\\]');

    const postFrom = join(directory, 'storefront-blog-post.css');
    const postResult = await postcss([tailwind({ optimize: true })]).process(
      await readFile(postFrom, 'utf8'),
      { from: postFrom, map: false }
    );
    expect(postResult.css).toContain('.min-h-\\[40vh\\]');
    expect(postResult.css).toContain('.rounded-3xl');
    expect(postResult.css).toContain('.border-store-background-text\\/10');
  }, 30_000);
});

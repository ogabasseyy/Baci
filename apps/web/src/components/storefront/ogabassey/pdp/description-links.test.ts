import { describe, expect, it } from 'vitest';
import { linkDescription } from './description-links';

const current = { id: '1', slug: 'iphone-16-pro', name: 'iPhone 16 Pro' };
const base = {
  id: '2',
  slug: 'iphone-16',
  name: 'iPhone 16',
  href: '/smartphones/iphone-16',
};
const plus = {
  id: '3',
  slug: 'iphone-16-plus',
  name: 'iPhone 16 Plus',
  href: '/smartphones/iphone-16-plus',
};
const catalogue = [
  base,
  plus,
  { ...current, href: '/smartphones/iphone-16-pro' },
];

describe('Ogabassey description links', () => {
  it('uses the longest exact product once, preserving casing, markup and the current model', () => {
    expect(
      linkDescription(
        '<p>iPhone 16 Pro vs <b>IPHONE 16 Plus</b> and iPhone 16. iPhone 16 again.</p>',
        current,
        catalogue
      )
    ).toBe(
      '<p>iPhone 16 Pro vs <b><a href="/smartphones/iphone-16-plus">IPHONE 16 Plus</a></b> and <a href="/smartphones/iphone-16">iPhone 16</a>. iPhone 16 again.</p>'
    );
  });
  it('skips existing links, attributes, headings, code and model continuations', () => {
    const html =
      '<h2>iPhone 16</h2><a href="/guide"><b>iPhone 16</b></a><code>iPhone 16</code><p title="iPhone 16">iPhone 16e, iPhone 16 Pro Max, iPhone 16 Plus+</p>';
    expect(linkDescription(html, current, catalogue)).toBe(html);
  });
  it('rejects aliases to self, duplicate names and external destinations', () => {
    for (const rows of [
      [{ ...base, id: '1' }],
      [{ ...base, slug: current.slug }],
      [{ ...base, href: '/smartphones/iphone-16-pro' }],
      [base, { ...base, id: '4' }],
      [{ ...base, href: '//evil.example/item' }],
    ]) {
      expect(linkDescription('iPhone 16', current, rows)).toBe('iPhone 16');
    }
  });
  it('leaves an unknown model suffix and plain URLs alone', () => {
    expect(
      linkDescription(
        'iPhone 16 Ultra or https://example.com/iPhone 16',
        current,
        [base]
      )
    ).toBe('iPhone 16 Ultra or https://example.com/iPhone 16');
  });
});

import { expect, it } from 'vitest';
import { readStorefrontFile } from '../../../../storefront-css-partition-read';

it('loads the shared footer styles on direct finder and comparison visits', () => {
  expect(
    readStorefrontFile('[slug]/(catalog)/(listing)/phone-finder/layout.tsx')
  ).toContain('StorefrontEagerListingCssLayout');
});
it('follows the storefront color scheme for comparison surfaces and text', () => {
  const css = readStorefrontFile('ogabassey/finder-tokens.css');
  const finder = readStorefrontFile(
    '[slug]/(catalog)/(listing)/phone-finder/finder.css'
  );
  expect(finder).not.toContain('color-scheme: light;');
  expect(css).toContain('--finder-cream: light-dark(#fff7eb, #140d0b);');
  expect(css).toContain('--finder-card: light-dark(#fffbf3, #221410);');
  expect(css).toContain('--finder-ink: light-dark(#1f1210, #fffbf3);');
});

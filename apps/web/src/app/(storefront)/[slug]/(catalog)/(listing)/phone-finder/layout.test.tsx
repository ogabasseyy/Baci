import { expect, it } from 'vitest';
import { readStorefrontFile } from '../../../../storefront-css-partition-read';

it('loads the shared footer styles on direct finder and comparison visits', () => {
  expect(
    readStorefrontFile('[slug]/(catalog)/(listing)/phone-finder/layout.tsx')
  ).toContain('StorefrontEagerListingCssLayout');
});

it('keeps the comparison palette independent of system dark mode', () => {
  const css = readStorefrontFile('ogabassey/finder-tokens.css');
  expect(css).toContain('--finder-cream: #fff7eb;');
  expect(css).toContain('--finder-card: #fffbf3;');
  expect(css).toContain('--finder-ink: #1f1210;');
});

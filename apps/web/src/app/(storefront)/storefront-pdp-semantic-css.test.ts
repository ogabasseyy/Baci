import { expect, it } from 'vitest';
import { STOREFRONT_PDP_DEFERRED_CSS } from './storefront-pdp-deferred-css';
import { STOREFRONT_PDP_SEMANTIC_CSS } from './storefront-pdp-semantic-css';

it('keeps deferred layout rules inside the product component layer', () => {
  const css = STOREFRONT_PDP_SEMANTIC_CSS.trim();
  expect(
    css.startsWith(`@layer components {\n${STOREFRONT_PDP_DEFERRED_CSS}`)
  ).toBe(true);
  expect(css.split(STOREFRONT_PDP_DEFERRED_CSS)).toHaveLength(2);
  expect(css).not.toContain('${');
});

it('preserves responsive product grids and the system dark-mode accent', () => {
  const css = STOREFRONT_PDP_SEMANTIC_CSS.replace(/\s+/g, ' ');
  expect(css).toContain(
    '[data-ogabassey-pdp-server-spec-grid] { grid-template-columns: repeat(2, minmax(0, 1fr))'
  );
  expect(css).toContain(
    '@media (min-width: 1280px) { .ogabassey-pdp-semantic-card-grid { grid-template-columns: repeat(3, minmax(0, 1fr))'
  );
  expect(css).toMatch(
    /@media \(prefers-color-scheme: dark\)[^}]*storefront-mode-system[^}]*var\(--storefront-dark-accent/
  );
});

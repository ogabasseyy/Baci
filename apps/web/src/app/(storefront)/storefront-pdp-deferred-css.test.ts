import { expect, it } from 'vitest';
import { STOREFRONT_PDP_DEFERRED_CSS } from './storefront-pdp-deferred-css';
import { STOREFRONT_PDP_SEMANTIC_CSS } from './storefront-pdp-semantic-css';

it('keeps offscreen rendering screen-only and reserves space for mounted rails', () => {
  expect(
    STOREFRONT_PDP_SEMANTIC_CSS.split(STOREFRONT_PDP_DEFERRED_CSS)
  ).toHaveLength(2);
  expect(STOREFRONT_PDP_DEFERRED_CSS).toMatch(
    /@media screen\s*\{[^}]*content-visibility: auto/
  );
  expect(STOREFRONT_PDP_DEFERRED_CSS).toMatch(
    /section\s*\{\s*min-block-size: 28rem/
  );
  expect(STOREFRONT_PDP_DEFERRED_CSS).toMatch(
    /@media \(min-width: 640px\)[^}]*min-block-size: 34rem/
  );
  expect(STOREFRONT_PDP_DEFERRED_CSS).toContain(
    '[data-ogabassey-pdp-deferred-rails] > div > section'
  );
});

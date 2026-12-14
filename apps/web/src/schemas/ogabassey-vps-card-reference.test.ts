import { expect, it } from 'vitest';
import { vpsCardReference } from './ogabassey-vps-card-reference';

it('limits conversation carryover to exact identifiers', () => {
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  expect(
    vpsCardReference.safeParse({ id, slug: null, variantId: null }).success
  ).toBe(true);
  expect(
    vpsCardReference.safeParse({ id, slug: 'iphone-11', variantId: null })
      .success
  ).toBe(true);
  expect(
    vpsCardReference.safeParse({ id, slug: 'iphone-11', variantId: id }).success
  ).toBe(true);
  expect(
    vpsCardReference.safeParse({ id, slug: 'iphone-11', variantId: 'name' })
      .success
  ).toBe(false);
  expect(
    vpsCardReference.safeParse({
      id,
      slug: 'iphone-11',
      variantId: null,
      name: 'phone',
    }).success
  ).toBe(false);
});

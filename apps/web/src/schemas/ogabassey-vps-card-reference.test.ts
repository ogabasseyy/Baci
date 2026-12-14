import { expect, it } from 'vitest';
import { vpsCardReference } from './ogabassey-vps-card-reference';

it('limits conversation carryover to exact identifiers', () => {
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  expect(vpsCardReference.safeParse({ id, variantId: null }).success).toBe(
    true
  );
  expect(vpsCardReference.safeParse({ id, variantId: id }).success).toBe(true);
  expect(vpsCardReference.safeParse({ id, variantId: 'name' }).success).toBe(
    false
  );
  expect(
    vpsCardReference.safeParse({ id, variantId: null, name: 'phone' }).success
  ).toBe(false);
});

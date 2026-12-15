import { describe, expect, it } from 'vitest';
import { validateOrderAssuranceItems } from './validate-order-assurance';

describe('validateOrderAssuranceItems', () => {
  it('rejects unbound multi-unit assured items', () => {
    expect(
      validateOrderAssuranceItems([{ has_assurance: true, quantity: 2 }], false)
    ).toContain('Ogabassey Assurance covers one device per order item');
  });

  it('allows unbound single-unit assured items and multi-unit uninsured items', () => {
    expect(
      validateOrderAssuranceItems(
        [
          { has_assurance: true, quantity: 1 },
          { has_assurance: false, quantity: 3 },
        ],
        false
      )
    ).toBeNull();
  });

  it('allows multi-unit assured items when bound to a shared cart', () => {
    expect(
      validateOrderAssuranceItems([{ has_assurance: true, quantity: 2 }], true)
    ).toBeNull();
  });
});

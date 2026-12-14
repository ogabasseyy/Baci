import { describe, expect, it } from 'vitest';
import { resolveSemanticInventoryTracking } from './resolve-semantic-inventory-tracking';

describe('resolveSemanticInventoryTracking', () => {
  it('preserves the parent setting unless at least one option has a finite stock policy', () => {
    expect(resolveSemanticInventoryTracking({ manage_stock: false })).toBe(
      false
    );
    expect(resolveSemanticInventoryTracking({ manage_stock: null })).toBeNull();
    expect(resolveSemanticInventoryTracking({ manage_stock: true })).toBe(true);
    expect(
      resolveSemanticInventoryTracking({
        manage_stock: false,
        inventory_tracking_policy: 'serialized_strict',
        variants: [
          { inventory_tracking_policy: 'off' },
          { inventory_tracking_policy: 'inherit' },
        ],
      })
    ).toBe(true);
    expect(
      resolveSemanticInventoryTracking({
        manage_stock: false,
        inventory_tracking_policy: 'serialized_strict',
        variants: [{ inventory_tracking_policy: 'off' }],
      })
    ).toBe(false);
    expect(
      resolveSemanticInventoryTracking({
        manage_stock: false,
        effective_policy: 'serialized_strict',
      })
    ).toBe(true);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import type { SharedCartDisplayItem } from '@/hooks/cart/cart-types';
import {
  consumeScopedCheckoutLineIds,
  getSelectedSharedCartLineIds,
  POD_SCOPED_CHECKOUT_LINES_STORAGE_KEY,
  resolveSharedCartSubsetSelection,
  saveScopedCheckoutLineIds,
} from './pod-checkout-subset';

describe('pod-checkout-subset', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('saves and consumes partial checkout line IDs once', () => {
    saveScopedCheckoutLineIds(['line-a', 'line-b'], true);
    expect(
      window.sessionStorage.getItem(POD_SCOPED_CHECKOUT_LINES_STORAGE_KEY)
    ).toBe(JSON.stringify(['line-a', 'line-b']));

    expect(consumeScopedCheckoutLineIds()).toEqual(['line-a', 'line-b']);
    expect(consumeScopedCheckoutLineIds()).toBeNull();
  });

  it('clears storage when checkout is not a partial subset', () => {
    saveScopedCheckoutLineIds(['line-a'], true);
    saveScopedCheckoutLineIds(['line-a', 'line-b'], false);
    expect(consumeScopedCheckoutLineIds()).toBeNull();
  });

  it('extracts shared-cart serverLineIds only when partial and all lines are synced', () => {
    const items = [
      { cartItemId: 'c1', serverLineId: 'srv-1' },
      { cartItemId: 'c2', serverLineId: 'srv-2' },
    ] as unknown as SharedCartDisplayItem[];

    expect(getSelectedSharedCartLineIds(items, true)).toEqual([
      'srv-1',
      'srv-2',
    ]);
    expect(getSelectedSharedCartLineIds(items, false)).toBeUndefined();

    const incomplete = [
      { cartItemId: 'c1', serverLineId: 'srv-1' },
      { cartItemId: 'c2' },
    ] as unknown as SharedCartDisplayItem[];
    expect(getSelectedSharedCartLineIds(incomplete, true)).toBeUndefined();
    expect(resolveSharedCartSubsetSelection(incomplete, true)).toEqual({
      kind: 'missing_line_ids',
    });
    expect(resolveSharedCartSubsetSelection(items, true)).toEqual({
      kind: 'subset',
      lineIds: ['srv-1', 'srv-2'],
    });
    expect(resolveSharedCartSubsetSelection(items, false)).toEqual({
      kind: 'full',
    });
  });
});

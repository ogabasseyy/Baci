import { beforeEach, describe, expect, it } from 'vitest';
import type { SharedCartDisplayItem } from '@/hooks/cart/cart-types';
import {
  consumeScopedCheckoutOrderCleanup,
  getSelectedSharedCartLineIds,
  POD_SCOPED_CHECKOUT_ORDERS_STORAGE_KEY,
  recordScopedCheckoutOrderCleanup,
  resolveSharedCartSubsetSelection,
} from './pod-checkout-subset';

describe('pod-checkout-subset', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('stores and consumes partial checkout line IDs keyed by orderId and reference', () => {
    recordScopedCheckoutOrderCleanup(
      ['order-1', 'ref-1'],
      ['line-a', 'line-b'],
      true
    );
    expect(
      window.localStorage.getItem(POD_SCOPED_CHECKOUT_ORDERS_STORAGE_KEY)
    ).toBeTruthy();

    expect(consumeScopedCheckoutOrderCleanup(['order-1', 'ref-1'])).toEqual({
      status: 'subset',
      lineIds: ['line-a', 'line-b'],
    });
    expect(consumeScopedCheckoutOrderCleanup(['order-1', 'ref-1'])).toEqual({
      status: 'already_cleaned',
    });
    expect(consumeScopedCheckoutOrderCleanup(['ref-1'])).toEqual({
      status: 'already_cleaned',
    });
  });

  it('keeps an earlier partial order selection intact when a later full-cart order is recorded', () => {
    recordScopedCheckoutOrderCleanup(['order-partial', 'ref-partial'], ['line-a'], true);
    recordScopedCheckoutOrderCleanup(['order-full', 'ref-full'], ['line-a', 'line-b'], false);

    // Completing the first partial order still consumes its exact subset
    expect(consumeScopedCheckoutOrderCleanup(['ref-partial'])).toEqual({
      status: 'subset',
      lineIds: ['line-a'],
    });
    // Completing the second full order consumes its full-cart entry
    expect(consumeScopedCheckoutOrderCleanup(['order-full'])).toEqual({
      status: 'full',
    });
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

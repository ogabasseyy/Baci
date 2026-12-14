import { describe, expect, it } from 'vitest';
import { catalogAvailabilityInternals } from './catalog-availability-internals';
import { UNBOUNDED_CATALOG_STOCK_QUANTITY } from './unbounded-catalog-stock-quantity';

const {
  buildInactiveAvailability,
  buildTrackedStrictAvailability,
  buildTrackedUnlimitedAvailability,
  buildUnmanagedAvailability,
  isInactiveProductStatus,
  isManagedFlag,
  resolveEffectiveTrackingPolicy,
  toFiniteInteger,
  toOptionalNonNegativeInteger,
} = catalogAvailabilityInternals;

describe('catalog-availability-internals', () => {
  it('normalizes integer quantities and clamps non-negative values', () => {
    expect(toFiniteInteger(4.9)).toBe(4);
    expect(toFiniteInteger('12')).toBe(12);
    expect(toFiniteInteger('  ')).toBeNull();
    expect(toFiniteInteger(Number.NaN)).toBeNull();
    expect(toOptionalNonNegativeInteger(-5)).toBe(0);
    expect(toOptionalNonNegativeInteger('7')).toBe(7);
  });

  it('evaluates inactive product statuses and effective tracking policy inheritance', () => {
    expect(isInactiveProductStatus('active')).toBe(false);
    expect(isInactiveProductStatus(undefined)).toBe(false);
    expect(isInactiveProductStatus('archived')).toBe(true);
    expect(isInactiveProductStatus('draft')).toBe(true);

    expect(resolveEffectiveTrackingPolicy('inherit', 'serialized_strict')).toBe(
      'serialized_strict'
    );
    expect(resolveEffectiveTrackingPolicy('off', 'serialized_strict')).toBe(
      'off'
    );
    expect(resolveEffectiveTrackingPolicy('inherit', 'inherit')).toBeNull();
  });

  it('honors nullManageStockPolicy and constructs canonical availability records', () => {
    expect(isManagedFlag(true)).toBe(true);
    expect(isManagedFlag(false)).toBe(false);
    expect(isManagedFlag(null)).toBe(false);
    expect(isManagedFlag(null, { nullManageStockPolicy: 'managed' })).toBe(
      true
    );

    expect(buildInactiveAvailability(5)).toMatchObject({
      mode: 'inactive',
      isPurchasable: false,
      publicQuantity: 0,
    });
    expect(buildTrackedUnlimitedAvailability(0, true)).toMatchObject({
      mode: 'tracked_unlimited',
      isPurchasable: true,
      publicQuantity: null,
      stock: UNBOUNDED_CATALOG_STOCK_QUANTITY,
      stockQuantity: UNBOUNDED_CATALOG_STOCK_QUANTITY,
    });
    expect(buildUnmanagedAvailability(0)).toMatchObject({
      mode: 'unmanaged',
      isPurchasable: true,
      publicQuantity: null,
      stockQuantity: UNBOUNDED_CATALOG_STOCK_QUANTITY,
    });
    expect(buildTrackedStrictAvailability(0)).toMatchObject({
      mode: 'tracked_strict',
      isPurchasable: false,
      publicQuantity: 0,
    });
  });
});

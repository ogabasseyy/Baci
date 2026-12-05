import { describe, expect, it } from 'vitest';
import type { ShipmentFlowGiglShipping } from './ShipmentFlowGiglMethod';
import {
  getShipmentFlowPrimaryActionLabel,
  isShipmentFlowPrimaryDisabled,
} from './ShipmentFlowSheet.actions';

const labelInput = {
  detailStepCount: 2,
  fulfillmentItemIndex: 0,
  hasGiglQuote: false,
  providerLabel: null,
  selectedMode: 'provider' as const,
  step: 'method' as const,
};

function waybill(state: string, linkable?: boolean) {
  return {
    state,
    preview: linkable === undefined ? null : { linkable },
  } as never;
}

describe('getShipmentFlowPrimaryActionLabel', () => {
  it('labels saving identifiers before moving to shipping', () => {
    expect(
      getShipmentFlowPrimaryActionLabel({ ...labelInput, step: 'details' })
    ).toBe('Save & Next Item');
    expect(
      getShipmentFlowPrimaryActionLabel({
        ...labelInput,
        fulfillmentItemIndex: 1,
        step: 'details',
      })
    ).toBe('Save & Continue');
    expect(
      getShipmentFlowPrimaryActionLabel({ ...labelInput, hasGiglQuote: true })
    ).toBe('Book with GIG Logistics');
    expect(
      getShipmentFlowPrimaryActionLabel({
        ...labelInput,
        selectedMode: 'self_fulfillment',
      })
    ).toBe('Continue to Rider');
    expect(
      getShipmentFlowPrimaryActionLabel({ ...labelInput, step: 'rider' })
    ).toBe('Mark Shipped');
  });

  it('checks a typed waybill before attaching it', () => {
    const input = { ...labelInput, selectedMode: 'external_waybill' as const };
    expect(getShipmentFlowPrimaryActionLabel(input)).toBe('Check Waybill');
    expect(
      getShipmentFlowPrimaryActionLabel({
        ...input,
        externalWaybill: waybill('preview', true),
      })
    ).toBe('Attach Waybill');
  });
});

describe('isShipmentFlowPrimaryDisabled', () => {
  const base = {
    canUseProvider: true,
    isRecoveryBlocking: false,
    selectedMode: 'external_waybill' as const,
    step: 'method' as const,
  };

  it('enables checking and attaching only when it can proceed', () => {
    expect(
      isShipmentFlowPrimaryDisabled({
        ...base,
        externalWaybill: waybill('idle'),
      })
    ).toBe(false);
    expect(
      isShipmentFlowPrimaryDisabled({
        ...base,
        externalWaybill: waybill('preview', true),
      })
    ).toBe(false);
    for (const state of [waybill('checking'), waybill('linking')]) {
      expect(
        isShipmentFlowPrimaryDisabled({ ...base, externalWaybill: state })
      ).toBe(true);
    }
    expect(
      isShipmentFlowPrimaryDisabled({
        ...base,
        externalWaybill: waybill('preview', false),
      })
    ).toBe(true);
    expect(isShipmentFlowPrimaryDisabled(base)).toBe(true);
  });

  it('keeps the provider and recovery rules', () => {
    expect(
      isShipmentFlowPrimaryDisabled({
        ...base,
        canUseProvider: false,
        selectedMode: 'provider',
      })
    ).toBe(true);
    expect(
      isShipmentFlowPrimaryDisabled({
        ...base,
        selectedMode: 'self_fulfillment',
      })
    ).toBe(false);
    expect(
      isShipmentFlowPrimaryDisabled({
        ...base,
        isRecoveryBlocking: true,
        selectedMode: 'self_fulfillment',
      })
    ).toBe(true);
  });

  it('waits for a GIG preview refresh before confirming the destination', () => {
    const shipping = {
      confirmSavedAddress: () => Promise.resolve(),
      isRefreshingSavedAddressQuote: true,
      state: 'ready',
    } as ShipmentFlowGiglShipping;
    expect(
      isShipmentFlowPrimaryDisabled({
        ...base,
        selectedMode: 'provider',
        giglShipping: shipping,
      })
    ).toBe(true);
  });
});

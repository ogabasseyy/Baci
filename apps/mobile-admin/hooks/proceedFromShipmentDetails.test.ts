import { QueryClient } from '@tanstack/react-query';
import { Alert } from 'react-native';
import { describe, expect, it, vi } from 'vitest';
import { proceedFromShipmentDetails } from './proceedFromShipmentDetails';

const from = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { from } }));
vi.mock('react-native', () => ({ Alert: { alert: vi.fn() } }));

function params() {
  return {
    fulfillmentDetails: { imei: '', serialNumber: '', items: [] },
    fulfillmentItemIndex: 0,
    merchantId: 'merchant-1',
    order: undefined,
    queryClient: new QueryClient(),
    requiresShipmentDetails: true,
    setFulfillmentItemIndex: vi.fn(),
    setIsShipmentSubmitting: vi.fn(),
    setShipmentFlowStep: vi.fn(),
  };
}

describe('proceedFromShipmentDetails', () => {
  it('continues without a write for orders that do not require identifiers', async () => {
    const input = { ...params(), requiresShipmentDetails: false };
    await proceedFromShipmentDetails(input);
    expect(input.setShipmentFlowStep).toHaveBeenCalledWith('method');
    expect(from).not.toHaveBeenCalled();
  });

  it('stays on details when required identifiers are missing', async () => {
    const input = params();
    await proceedFromShipmentDetails(input);
    expect(Alert.alert).toHaveBeenCalledWith(
      'Required',
      expect.stringMatching(/IMEI or serial/)
    );
    expect(input.setShipmentFlowStep).not.toHaveBeenCalled();
  });
});

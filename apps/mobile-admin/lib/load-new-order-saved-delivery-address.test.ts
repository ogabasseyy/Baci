import { describe, expect, it, vi } from 'vitest';
import type { SelectableCustomer } from '@/components/orders/new-order.types';
import { fetchCustomerSavedAddresses } from '@/hooks/fetch-customer-saved-addresses';
import { loadNewOrderSavedDeliveryAddress } from './load-new-order-saved-delivery-address';

vi.mock('@/hooks/fetch-customer-saved-addresses', () => ({
  fetchCustomerSavedAddresses: vi.fn(),
}));

const profile = {
  id: 'customer-1',
  address: '',
  latitude: 6,
  longitude: 3,
} as SelectableCustomer;
const saved = { address: '14 Plot Road', city: 'Ikeja', state: 'Lagos' };

describe('loadNewOrderSavedDeliveryAddress', () => {
  it('loads the selected customer only and reports a failed lookup', async () => {
    vi.mocked(fetchCustomerSavedAddresses)
      .mockResolvedValueOnce([{ ...saved, phone: '(0802) 0000000' }])
      .mockRejectedValueOnce(new Error('Unavailable'));

    await expect(
      loadNewOrderSavedDeliveryAddress('merchant-1', profile)
    ).resolves.toMatchObject({ ...saved, deliveryPhone: '(0802) 0000000' });
    expect(fetchCustomerSavedAddresses).toHaveBeenCalledWith(
      'merchant-1',
      'customer-1'
    );
    await expect(
      loadNewOrderSavedDeliveryAddress('merchant-1', profile)
    ).rejects.toThrow('Unavailable');
  });
});

import { fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';
import { NewOrderCustomerDeliveryAddress } from './NewOrderCustomerDeliveryAddress';
import type { CustomerInfo, DeliveryInfo } from './new-order.types';

const mountTracker = vi.fn();

vi.mock('./NewOrderAddressInput', () => ({
  NewOrderAddressInput: ({
    controller,
    googleMapsApiKey,
  }: {
    controller: {
      colors: unknown;
      deliveryInfo: DeliveryInfo;
      setDeliveryInfo: (
        update: DeliveryInfo | ((prev: DeliveryInfo) => DeliveryInfo)
      ) => void;
    };
    googleMapsApiKey: string | undefined;
  }) => {
    useEffect(() => {
      mountTracker(googleMapsApiKey);
    }, [googleMapsApiKey]);
    return (
      <div>
        <output aria-label="Delivery summary">
          {JSON.stringify({
            address: controller.deliveryInfo.address,
            city: controller.deliveryInfo.city,
            state: controller.deliveryInfo.state,
            hasColors: Boolean(controller.colors),
            googleMapsApiKey,
          })}
        </output>
        <button
          type="button"
          onClick={() =>
            controller.setDeliveryInfo((prev) => ({
              ...prev,
              address: '1 Allen Avenue,',
            }))
          }
        >
          Format street
        </button>
        <button
          type="button"
          onClick={() =>
            controller.setDeliveryInfo((prev) => ({
              ...prev,
              city: 'Yaba',
            }))
          }
        >
          Change city
        </button>
      </div>
    );
  },
}));

const initialCustomer: CustomerInfo = {
  id: 'customer-1',
  name: 'Buyer Name',
  email: 'buyer@example.test',
  phone: '08030000000',
  deliveryName: 'Saved Recipient',
  deliveryPhone: '08099999999',
  address: '1 Allen Avenue',
  country: 'Nigeria',
  countryCode: 'NG',
};

describe('NewOrderCustomerDeliveryAddress', () => {
  it('wires delivery state, defaults locality strings, remounts on selection change, and applies updates', () => {
    mountTracker.mockClear();

    function Harness({ revision }: { revision: number }) {
      const [customer, setCustomer] = useState<CustomerInfo>(initialCustomer);
      return (
        <>
          <output aria-label="Customer recipient">
            {`${customer.deliveryName ?? 'none'}|${customer.deliveryPhone ?? 'none'}|${customer.city ?? ''}`}
          </output>
          <NewOrderCustomerDeliveryAddress
            controller={{
              colors: LIGHT_COLORS,
              customer,
              customerSelectionRevision: revision,
              setCustomer,
            }}
            googleMapsApiKey="maps-key"
          />
        </>
      );
    }

    const { rerender } = render(<Harness revision={1} />);
    expect(
      JSON.parse(screen.getByLabelText('Delivery summary').textContent ?? '{}')
    ).toEqual({
      address: '1 Allen Avenue',
      city: '',
      state: '',
      hasColors: true,
      googleMapsApiKey: 'maps-key',
    });
    expect(mountTracker).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('Format street'));
    expect(screen.getByLabelText('Customer recipient').textContent).toBe(
      'Saved Recipient|08099999999|'
    );

    fireEvent.click(screen.getByText('Change city'));
    expect(screen.getByLabelText('Customer recipient').textContent).toBe(
      'none|none|Yaba'
    );

    rerender(<Harness revision={2} />);
    expect(mountTracker).toHaveBeenCalledTimes(2);
  });
});

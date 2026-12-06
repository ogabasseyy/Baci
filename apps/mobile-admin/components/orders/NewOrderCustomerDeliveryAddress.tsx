import { View } from 'react-native';
import type { useNewOrderController } from '@/hooks/useNewOrderController';
import { applyCustomerDeliveryAddressUpdate } from './apply-customer-delivery-address-update';
import { NewOrderAddressInput } from './NewOrderAddressInput';

interface Props {
  controller: Pick<
    ReturnType<typeof useNewOrderController>,
    'colors' | 'customer' | 'customerSelectionRevision' | 'setCustomer'
  >;
  googleMapsApiKey: string | undefined;
}

export function NewOrderCustomerDeliveryAddress({
  controller,
  googleMapsApiKey,
}: Props) {
  const { colors, customer, customerSelectionRevision, setCustomer } =
    controller;
  return (
    <View style={{ padding: 16 }}>
      <NewOrderAddressInput
        key={customerSelectionRevision}
        controller={{
          colors,
          deliveryInfo: {
            ...customer,
            city: customer.city ?? '',
            state: customer.state ?? '',
          },
          setDeliveryInfo: (update) =>
            setCustomer((previous) =>
              applyCustomerDeliveryAddressUpdate(previous, update)
            ),
        }}
        googleMapsApiKey={googleMapsApiKey}
      />
    </View>
  );
}

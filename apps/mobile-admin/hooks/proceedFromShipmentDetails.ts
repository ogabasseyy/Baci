import type { QueryClient } from '@tanstack/react-query';
import { Alert } from 'react-native';
import type { OrderDetailsRecord } from '@/components/orders/order-details.types';
import { buildOrderFulfillmentDetailsForPersistence } from '@/lib/order-fulfillment-identifiers';
import {
  areFulfillmentDetailsComplete,
  getFirstIncompleteFulfillmentItemIndex,
  type ShipmentFlowStep,
  type ShipmentFulfillmentDetails,
  shouldPersistFulfillmentDetails,
} from '@/lib/order-shipment';
import { supabase } from '@/lib/supabase';

interface ShipmentDetailsParams {
  fulfillmentDetails: ShipmentFulfillmentDetails;
  fulfillmentItemIndex: number;
  merchantId: string | undefined;
  order: OrderDetailsRecord | undefined;
  queryClient: QueryClient;
  requiresShipmentDetails: boolean;
  setFulfillmentItemIndex: (index: number) => void;
  setIsShipmentSubmitting: (submitting: boolean) => void;
  setShipmentFlowStep: (step: ShipmentFlowStep) => void;
}

export async function proceedFromShipmentDetails({
  fulfillmentDetails,
  fulfillmentItemIndex,
  merchantId,
  order,
  queryClient,
  requiresShipmentDetails,
  setFulfillmentItemIndex,
  setIsShipmentSubmitting,
  setShipmentFlowStep,
}: ShipmentDetailsParams) {
  if (!requiresShipmentDetails) {
    setShipmentFlowStep('method');
    return;
  }

  const { items } = fulfillmentDetails;
  const item = items[fulfillmentItemIndex];
  if (
    !(item?.imei.trim() || item?.serialNumber.trim()) &&
    !(items.length === 0 && shouldPersistFulfillmentDetails(fulfillmentDetails))
  ) {
    Alert.alert('Required', 'Please enter the IMEI or serial number');
    return;
  }

  const hasNextItem = fulfillmentItemIndex < items.length - 1;
  if (!hasNextItem && !areFulfillmentDetailsComplete(fulfillmentDetails)) {
    const incompleteIndex =
      getFirstIncompleteFulfillmentItemIndex(fulfillmentDetails);
    setFulfillmentItemIndex(Math.max(incompleteIndex, 0));
    Alert.alert('Required', 'Please enter every device IMEI or serial number');
    return;
  }

  if (!order || !merchantId) {
    Alert.alert('Could not save details', 'Order information is unavailable.');
    return;
  }

  const query = { queryKey: ['order', order.id, merchantId] };
  setIsShipmentSubmitting(true);
  try {
    const { data, error } = await supabase
      .from('orders')
      .update({
        fulfillment_details:
          buildOrderFulfillmentDetailsForPersistence(fulfillmentDetails),
      })
      .eq('id', order.id)
      .eq('merchant_id', merchantId)
      // Compare the typed database timestamp at its original precision.
      .eq('updated_at', order.updated_at)
      .select('fulfillment_details, updated_at')
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      await queryClient.invalidateQueries(query);
      Alert.alert(
        'Order changed',
        'Close and reopen Ship Order to load the latest details before saving.'
      );
      return;
    }

    // Receipt actions read this cache, so they can use the saved details
    // immediately, even if the merchant closes the flow before shipping.
    await queryClient.cancelQueries(query);
    queryClient.setQueriesData<OrderDetailsRecord>(query, (current) =>
      current ? { ...current, ...data } : current
    );

    if (hasNextItem) {
      setFulfillmentItemIndex(fulfillmentItemIndex + 1);
    } else {
      setShipmentFlowStep('method');
    }
  } catch {
    Alert.alert(
      'Could not save details',
      'Please try saving the IMEI or serial number again.'
    );
  } finally {
    setIsShipmentSubmitting(false);
  }
}

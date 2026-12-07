import { Alert } from 'react-native';
import { AssuranceActivationModal } from '@/components/assurance/AssuranceActivationModal';
import { AssuranceFlowWebViewModal } from '@/components/assurance/AssuranceFlowWebViewModal';
import {
  type ActivatableAssuranceItem,
  buildSdkClaimBridgeUrl,
} from '@/components/assurance/assurance-api';
import type { OrderDetails } from './OrderDetailsScreen.types';
import { resolveOrderActivatableItem } from './order-details-data';

export function createOrderSdkClaimWebFlow(
  policy?: {
    mycover_product_id?: string | null;
    mycover_policy_number?: string | null;
  } | null,
  email?: string | null
): { url: string; title: string } {
  return {
    url: buildSdkClaimBridgeUrl({
      productId: policy?.mycover_product_id,
      policyNumber: policy?.mycover_policy_number,
      email,
    }),
    title: 'Report Damage / Claim',
  };
}

export async function promptOrderAssuranceActivation(
  order: OrderDetails,
  onSelect: (item: ActivatableAssuranceItem) => void
) {
  try {
    const item = await resolveOrderActivatableItem(order);
    if (!item) {
      Alert.alert(
        'Ogabassey Assurance',
        'No eligible delivered item is waiting for activation on this order.'
      );
      return;
    }
    onSelect(item);
  } catch (err) {
    Alert.alert(
      'Ogabassey Assurance',
      err instanceof Error
        ? err.message
        : 'Unable to load assurance activation details.'
    );
  }
}

interface OrderDetailsAssuranceModalsProps {
  activatingItem: ActivatableAssuranceItem | null;
  webFlow: { url: string; title: string } | null;
  onCloseActivation: () => void;
  onCloseWebFlow: () => void;
  onOpenInspectionUrl: (url: string) => void;
  onRefresh: () => void;
}

export function OrderDetailsAssuranceModals({
  activatingItem,
  webFlow,
  onCloseActivation,
  onCloseWebFlow,
  onOpenInspectionUrl,
  onRefresh,
}: OrderDetailsAssuranceModalsProps) {
  return (
    <>
      {activatingItem && (
        <AssuranceActivationModal
          key={activatingItem.orderItemId}
          item={activatingItem}
          visible
          onClose={onCloseActivation}
          onActivated={(inspectionLink) => {
            onCloseActivation();
            onRefresh();
            if (inspectionLink) {
              onOpenInspectionUrl(inspectionLink);
            }
          }}
        />
      )}

      <AssuranceFlowWebViewModal
        visible={Boolean(webFlow)}
        url={webFlow?.url ?? null}
        title={webFlow?.title}
        onClose={onCloseWebFlow}
        onCompleted={onRefresh}
      />
    </>
  );
}

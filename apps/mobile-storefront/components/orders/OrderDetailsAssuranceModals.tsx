import { useState } from 'react';
import { Alert } from 'react-native';
import { AssuranceActivationModal } from '@/components/assurance/AssuranceActivationModal';
import { AssuranceFlowWebViewModal } from '@/components/assurance/AssuranceFlowWebViewModal';
import {
  type ActivatableAssuranceItem,
  buildSdkClaimBridgeUrl,
  fetchOrderAssuranceSummary,
} from '@/components/assurance/assurance-api';
import { createInsuranceFlowActions } from './insurance-flow-actions';
import { OrderDetailsInsuranceCard } from './OrderDetailsInsuranceCard';
import { OptionBActivationCard } from './OrderDetailsInsuranceCard.primitives';
import type {
  OrderDetailsInsuranceCardColors,
  OrderDetailsInsurancePolicy,
} from './OrderDetailsInsuranceCard.types';
import type { OrderDetails } from './OrderDetailsScreen.types';
import { resolveOrderActivatableItem } from './order-details-data';

export async function openOrderSdkClaimWebFlow(
  orderId: string,
  onOpen: (flow: { url: string; title: string }) => void,
  preferredPolicyId?: string | null
) {
  try {
    const summary = await fetchOrderAssuranceSummary(orderId);
    const policy = preferredPolicyId
      ? summary.policies?.find((entry) => entry.id === preferredPolicyId)
      : summary.policies?.[0];
    const url =
      policy?.claimLink?.trim() ||
      buildSdkClaimBridgeUrl(policy?.sdkClaimToken);
    if (!url) {
      Alert.alert(
        'Ogabassey Assurance',
        'Claim window is unavailable right now. Please contact support.'
      );
      return;
    }
    onOpen({
      url,
      title: 'Report Damage / Claim',
    });
  } catch (err) {
    Alert.alert(
      'Ogabassey Assurance',
      err instanceof Error
        ? err.message
        : 'Unable to open your claim window right now.'
    );
  }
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

interface OrderDetailsAssuranceSectionProps {
  colors: OrderDetailsInsuranceCardColors;
  insurancePolicy: OrderDetailsInsurancePolicy | null;
  onContactSupport: () => void;
  onRefresh: () => void;
  order: OrderDetails;
}

export function OrderDetailsAssuranceSection({
  colors,
  insurancePolicy,
  onContactSupport,
  onRefresh,
  order,
}: OrderDetailsAssuranceSectionProps) {
  const [activatingItem, setActivatingItem] =
    useState<ActivatableAssuranceItem | null>(null);
  const [webFlow, setWebFlow] = useState<{ url: string; title: string } | null>(
    null
  );
  const insuranceFlows = createInsuranceFlowActions(onContactSupport, {
    onOpenInAppUrl: (url, title) => setWebFlow({ url, title }),
    onOpenSdkClaim: () => {
      void openOrderSdkClaimWebFlow(order.id, setWebFlow, insurancePolicy?.id);
    },
  });

  const assuredItemCount = order.items.filter(
    (item) => item.has_assurance
  ).length;
  const isDelivered =
    order.shipping_status === 'delivered' ||
    order.shipping_status === 'completed';
  const isPaid = order.payment_status === 'paid';
  const showRemainingActivationCard = Boolean(
    insurancePolicy &&
      isPaid &&
      isDelivered &&
      (assuredItemCount > 1 || insurancePolicy.status === 'failed')
  );

  return (
    <>
      <OrderDetailsInsuranceCard
        colors={colors}
        hasAssuranceItems={assuredItemCount > 0}
        insurancePolicy={insurancePolicy}
        isDelivered={isDelivered}
        isPaid={isPaid}
        onActivateProtection={() =>
          void promptOrderAssuranceActivation(order, setActivatingItem)
        }
        onCompleteInspection={insuranceFlows.openInsuranceFlowUrl}
        onFileClaim={insuranceFlows.openInsuranceFlowUrl}
        onFileClaimFallback={insuranceFlows.openInsuranceClaimFallback}
        onOpenCertificate={insuranceFlows.openInsuranceCertificateUrl}
      />

      {showRemainingActivationCard && (
        <OptionBActivationCard
          colors={colors}
          isDelivered={isDelivered}
          onActivateProtection={() =>
            void promptOrderAssuranceActivation(order, setActivatingItem)
          }
        />
      )}

      <OrderDetailsAssuranceModals
        activatingItem={activatingItem}
        webFlow={webFlow}
        onCloseActivation={() => setActivatingItem(null)}
        onCloseWebFlow={() => setWebFlow(null)}
        onOpenInspectionUrl={insuranceFlows.openInsuranceFlowUrl}
        onRefresh={onRefresh}
      />
    </>
  );
}

import type {
  PayOnDeliveryManagementState,
  PayOnDeliveryRuleDelete,
  PayOnDeliveryRuleUpsert,
  PayOnDeliverySelectorItem,
  PayOnDeliverySettingsPatch,
} from '@baci/shared/contracts';
import { apiClient } from '@/lib/api-client';

export function fetchMobilePodState(
  merchantId: string
): Promise<PayOnDeliveryManagementState> {
  return apiClient<PayOnDeliveryManagementState>(
    `/api/merchant/pay-on-delivery/settings?merchantId=${encodeURIComponent(merchantId)}`
  );
}

export function saveMobilePodSettings(
  payload: PayOnDeliverySettingsPatch
): Promise<PayOnDeliveryManagementState> {
  return apiClient<PayOnDeliveryManagementState>(
    '/api/merchant/pay-on-delivery/settings',
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export function upsertMobilePodRule(
  payload: PayOnDeliveryRuleUpsert
): Promise<PayOnDeliveryManagementState> {
  return apiClient<PayOnDeliveryManagementState>(
    '/api/merchant/pay-on-delivery/rules',
    {
      method: payload.ruleId ? 'PATCH' : 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function deleteMobilePodRule(
  payload: PayOnDeliveryRuleDelete
): Promise<PayOnDeliveryManagementState> {
  return apiClient<PayOnDeliveryManagementState>(
    '/api/merchant/pay-on-delivery/rules',
    {
      method: 'DELETE',
      body: JSON.stringify(payload),
    }
  );
}

export async function searchMobilePodTargets(params: {
  merchantId: string;
  targetType: 'product' | 'brand' | 'category';
  search: string;
}): Promise<PayOnDeliverySelectorItem[]> {
  const query = new URLSearchParams({
    merchantId: params.merchantId,
    targetType: params.targetType,
    search: params.search,
    limit: '25',
  });
  const data = await apiClient<{ items: PayOnDeliverySelectorItem[] }>(
    `/api/merchant/pay-on-delivery/selectors?${query.toString()}`
  );
  return data.items;
}

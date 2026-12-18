import type {
  PayOnDeliveryManagementState,
  PayOnDeliveryRuleDelete,
  PayOnDeliveryRuleUpsert,
  PayOnDeliverySelectorItem,
  PayOnDeliverySettingsPatch,
} from '@baci/shared/contracts';
import { fetchWithCsrf } from '@/lib/api-client';

export class PodApiConflictError extends Error {
  readonly state: PayOnDeliveryManagementState | null;

  constructor(message: string, state: PayOnDeliveryManagementState | null) {
    super(message);
    this.name = 'PodApiConflictError';
    this.state = state;
  }
}

async function parseApiResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    state?: PayOnDeliveryManagementState;
  };
  if (response.status === 409 && payload.state) {
    throw new PodApiConflictError(
      payload.error || 'Settings changed in another session.',
      payload.state
    );
  }
  if (!response.ok) {
    throw new Error(payload.error || 'Request failed');
  }
  return payload as T;
}

export async function fetchPodManagementState(
  merchantId?: string
): Promise<PayOnDeliveryManagementState> {
  const query = merchantId
    ? `?merchantId=${encodeURIComponent(merchantId)}`
    : '';
  const res = await fetch(`/api/merchant/pay-on-delivery/settings${query}`, {
    cache: 'no-store',
  });
  return parseApiResponse<PayOnDeliveryManagementState>(res);
}

export async function savePodSettings(
  payload: PayOnDeliverySettingsPatch
): Promise<PayOnDeliveryManagementState> {
  const res = await fetchWithCsrf('/api/merchant/pay-on-delivery/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseApiResponse<PayOnDeliveryManagementState>(res);
}

export async function upsertPodRule(
  payload: PayOnDeliveryRuleUpsert
): Promise<PayOnDeliveryManagementState> {
  const res = await fetchWithCsrf('/api/merchant/pay-on-delivery/rules', {
    method: payload.ruleId ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseApiResponse<PayOnDeliveryManagementState>(res);
}

export async function deletePodRule(
  payload: PayOnDeliveryRuleDelete
): Promise<PayOnDeliveryManagementState> {
  const res = await fetchWithCsrf('/api/merchant/pay-on-delivery/rules', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseApiResponse<PayOnDeliveryManagementState>(res);
}

export async function searchPodTargets(params: {
  merchantId?: string;
  targetType: 'product' | 'brand' | 'category';
  search: string;
}): Promise<PayOnDeliverySelectorItem[]> {
  const query = new URLSearchParams({
    targetType: params.targetType,
    search: params.search,
    limit: '25',
  });
  if (params.merchantId) {
    query.set('merchantId', params.merchantId);
  }
  const res = await fetch(
    `/api/merchant/pay-on-delivery/selectors?${query.toString()}`,
    { cache: 'no-store' }
  );
  const data = await parseApiResponse<{ items: PayOnDeliverySelectorItem[] }>(
    res
  );
  return data.items;
}

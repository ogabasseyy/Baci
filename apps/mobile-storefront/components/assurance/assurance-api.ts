import { EXPO_PUBLIC_API_URL } from '@/env';
import { supabase } from '@/lib/supabase';

export interface CustomerAssurancePolicy {
  id: string;
  orderId: string | null;
  orderItemId: string | null;
  orderNumber: string | null;
  policyType: string;
  mycoverProductId: string | null;
  policyNumber: string | null;
  provider: string;
  status: string | null;
  source: string;
  startDate: string | null;
  expiryDate: string | null;
  premium: number;
  coverage: number;
  itemsInsured: unknown;
  claimStatus: string;
  claimStage: string | null;
  claimProgress: string | null;
  claimComment: string | null;
  certificateUrl: string | null;
  claimLink: string | null;
  inspectionLink: string | null;
  inspectionStatus: string | null;
  activationFailureReason: string | null;
  orderDelivered: boolean;
  sdkClaimToken?: string | null;
}

export interface ActivatableAssuranceItem {
  orderId: string;
  orderNumber: string | null;
  orderItemId: string;
  productId: string | null;
  name: string;
  price: number;
  assuranceFee: number;
  deviceType: 'Phone' | 'Laptop' | 'Others';
  deviceMake: string;
  deviceModel: string;
  deviceColor: string | null;
  imei: string | null;
  serialNumber: string | null;
  imageUrl: string | null;
  deliveredAt: string | null;
  mycoverProductId: string;
}

export interface AssurancePoliciesResponse {
  policies: CustomerAssurancePolicy[];
  activatableItems: ActivatableAssuranceItem[];
  mycoverPublicKey: string | null;
  isTestMode: boolean;
}

export interface OrderAssuranceResponse {
  found: boolean;
  orderDelivered?: boolean;
  mycoverPublicKey?: string | null;
  isTestMode?: boolean;
  policies: CustomerAssurancePolicy[];
  activatableItems?: ActivatableAssuranceItem[];
}

export interface ActivateAssurancePayload {
  orderId: string;
  orderItemId: string;
  gender: 'Male' | 'Female';
  dateOfBirth: string;
  imei?: string;
  serialNumber?: string;
  deviceColor?: string;
  deviceMake?: string;
  deviceModel?: string;
  deviceType?: 'Phone' | 'Laptop' | 'Others';
  photoUri?: string | null;
  photoType?: string | null;
  photoName?: string | null;
}

export interface ActivateAssuranceResult {
  policyId: string;
  status: 'active' | 'processing' | 'failed';
  policyNumber: string | null;
  inspectionLink: string | null;
  claimLink: string | null;
  failureReason?: string | null;
  alreadyExisted: boolean;
}

export function getAssuranceApiBaseUrl(): string {
  return (EXPO_PUBLIC_API_URL || 'https://usebaci.com').replace(/\/$/, '');
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) {
    throw new Error('Please sign in to access Ogabassey Assurance.');
  }
  return {
    Authorization: `Bearer ${session.access_token}`,
  };
}

export async function fetchCustomerAssurancePolicies(): Promise<AssurancePoliciesResponse> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${getAssuranceApiBaseUrl()}/api/insurance/policies`,
    {
      method: 'GET',
      headers,
    }
  );
  const json = (await response.json()) as AssurancePoliciesResponse & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(
      json.error || 'Failed to load Ogabassey Assurance policies.'
    );
  }
  return json;
}

export async function fetchOrderAssuranceSummary(
  orderId: string
): Promise<OrderAssuranceResponse> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${getAssuranceApiBaseUrl()}/api/insurance/policy/${encodeURIComponent(orderId)}`,
    {
      method: 'GET',
      headers,
    }
  );
  const json = (await response.json()) as OrderAssuranceResponse & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(json.error || 'Failed to load order assurance status.');
  }
  return json;
}

export async function activateCustomerAssurance(
  payload: ActivateAssurancePayload
): Promise<ActivateAssuranceResult> {
  const authHeaders = await getAuthHeaders();
  const url = `${getAssuranceApiBaseUrl()}/api/insurance/activate`;

  let body: BodyInit;
  const headers: Record<string, string> = { ...authHeaders };

  if (payload.photoUri) {
    const form = new FormData();
    form.append('orderId', payload.orderId);
    form.append('orderItemId', payload.orderItemId);
    form.append('gender', payload.gender);
    form.append('dateOfBirth', payload.dateOfBirth);
    if (payload.imei?.trim()) form.append('imei', payload.imei.trim());
    if (payload.serialNumber?.trim()) {
      form.append('serialNumber', payload.serialNumber.trim());
    }
    if (payload.deviceColor?.trim()) {
      form.append('deviceColor', payload.deviceColor.trim());
    }
    if (payload.deviceType) form.append('deviceType', payload.deviceType);
    if (payload.deviceMake) form.append('deviceMake', payload.deviceMake);
    if (payload.deviceModel) form.append('deviceModel', payload.deviceModel);
    form.append('devicePhoto', {
      uri: payload.photoUri,
      name: payload.photoName || 'device-photo.jpg',
      type: payload.photoType || 'image/jpeg',
    } as unknown as Blob);
    body = form;
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({
      orderId: payload.orderId,
      orderItemId: payload.orderItemId,
      gender: payload.gender,
      dateOfBirth: payload.dateOfBirth,
      imei: payload.imei?.trim() || undefined,
      serialNumber: payload.serialNumber?.trim() || undefined,
      deviceColor: payload.deviceColor?.trim() || undefined,
      deviceType: payload.deviceType,
      deviceMake: payload.deviceMake,
      deviceModel: payload.deviceModel,
    });
  }

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body,
  });
  const json = (await response.json()) as ActivateAssuranceResult & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(json.error || 'Failed to activate Ogabassey Assurance.');
  }
  return json;
}

export async function reconcileCustomerAssurancePolicy(
  policyId: string
): Promise<ActivateAssuranceResult> {
  const headers = await getAuthHeaders();
  const baseUrl = getAssuranceApiBaseUrl();
  const response = await fetch(`${baseUrl}/api/insurance/reconcile`, {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ policyId }),
  });
  const json = (await response.json()) as ActivateAssuranceResult & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(json.error || 'Failed to check activation status.');
  }
  return json;
}

export function buildSdkClaimBridgeUrl(
  token: string | null | undefined
): string | null {
  const trimmed = token?.trim();
  if (!trimmed) return null;
  return `${getAssuranceApiBaseUrl()}/insurance/sdk-claim?token=${encodeURIComponent(trimmed)}`;
}

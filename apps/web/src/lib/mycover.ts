/**
 * MyCover.ai Insurance API Client (v2)
 *
 * Provides gadget insurance (device protection) for e-commerce orders.
 * Documentation: https://docs.mycover.ai
 */

import { getMyCoverPublicKey, getMyCoverSecretKey } from '@/env';

const MYCOVER_BASE_URL = 'https://v2.api.mycover.ai/v2';

export interface MyCoverProductConfig {
  name: string;
  providerName: string;
  minAmount: number;
  rate?: number;
  fixedPremium?: number;
  category: 'gadget' | 'laptop';
}

/** Known product configs — avoids API calls just to get provider name & rules */
export const MYCOVER_PRODUCTS: Record<string, MyCoverProductConfig> = {
  'eec0711c-1e4a-453b-a26c-2726e0a1a7cc': {
    name: 'Gadget Cover V2',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 100_000,
    rate: 0.05,
    category: 'gadget',
  },
  '5776bfc5-a387-4980-8ca4-708c0f083314': {
    name: 'Laptop Insurance (Basic)',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 10_000,
    rate: 0.05,
    category: 'laptop',
  },
  '5886bfc5-a387-4980-8ca4-708c0f083325': {
    name: 'Laptop Insurance (Standard)',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 10_000,
    rate: 0.07,
    category: 'laptop',
  },
  '4ee0455d-2ffb-4b3b-8849-935d6269d9ad': {
    name: 'PrimeProtect Plus',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 100_000,
    fixedPremium: 30_000,
    category: 'gadget',
  },
  '1bd9437e-3654-49fc-88bb-ef270cd64c21': {
    name: 'FlexiGuard Mini',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 100_000,
    fixedPremium: 4_000,
    category: 'gadget',
  },
  '46240c74-fc6f-42f5-a0d2-66800b22d9aa': {
    name: 'Device Cover',
    providerName: 'Coronation Insurance Plc',
    minAmount: 100_000,
    rate: 0.05,
    category: 'gadget',
  },
  '88e7008e-0cb6-4559-a146-ee2bb9770c71': {
    name: 'FlexiGuard',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 100_000,
    fixedPremium: 8_000,
    category: 'gadget',
  },
  'ba773a8f-2072-4fa2-a8fb-bc7e0ab1e7b3': {
    name: 'PrimeProtect',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 100_000,
    fixedPremium: 16_000,
    category: 'gadget',
  },
  '01d11296-8f05-4ca6-9f8b-cb49d1e8b035': {
    name: 'FlexiGuard Plus',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 100_000,
    fixedPremium: 12_000,
    category: 'gadget',
  },
  'ffb0711c-1e4a-453b-a26c-2726e0a1a7bb': {
    name: 'Gadget Cover',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 100_000,
    rate: 0.05,
    category: 'gadget',
  },
};

interface MyCoverConfig {
  secretKey: string;
  publicKey?: string;
}

export interface PurchaseGadgetParams {
  product_id: string;

  // Customer details
  first_name: string;
  last_name: string;
  email: string;
  phone_number: string; // International format: 234...
  gender: 'Male' | 'Female';
  date_of_birth: string; // YYYY-MM-DD
  address: string;

  // Device details
  device_type:
    | 'Phone'
    | 'Laptop'
    | 'Tablet'
    | 'Smart Watch'
    | 'Others'
    | string;
  device_make: string;
  device_model: string;
  device_color: string;
  serial_number: string;
  imei?: string;
  device_purchase_date: string; // YYYY-MM-DD
  image_url: string;
  value: number;
  bought_for_self?: boolean;
  reference_id?: string;
}

export interface MyCoverInitiateResponse {
  request_id?: string;
  reference_id?: string;
  status?: 'processing' | 'completed' | 'failed';
  status_url?: string;
  policy?: MyCoverPolicy;
}

export interface MyCoverRequestStatusResponse {
  request_id?: string;
  reference_id?: string;
  status: 'processing' | 'completed' | 'failed';
  policy?: MyCoverPolicy;
  failure_reason?: string;
  data?: {
    policy?: MyCoverPolicy;
  };
}

export interface MyCoverPolicy {
  id: string;
  policy_number: string;
  is_active: boolean;
  customer_id: string;
  distributor_id?: string;
  start_date: string;
  expiration_date: string;
  amount: string; // Premium charged (source of truth)
  purchase_id: string;
  product_id: string;
  provider_id: string;
  certificate_url: string | null;
  meta?: { policy_number?: string };
}

interface MyCoverResponse<T> {
  responseCode: number;
  responseText: string;
  data: T;
}

interface WalletBalance {
  balance: string;
  commission_balance: string;
}

interface ListPoliciesParams {
  page?: number;
  limit?: number;
  is_active?: boolean;
  search?: string;
  product_id?: string;
  activated_at_start?: string;
  activated_at_end?: string;
  expired_at_start?: string;
  expired_at_end?: string;
}

interface ListClaimsParams {
  page?: number;
  limit?: number;
  status?: string;
  type?: string;
  start_date?: string;
  end_date?: string;
  customer_id?: string;
  search?: string;
}

interface MyCoverClaim {
  id: string;
  [key: string]: unknown;
}

interface MyCoverProduct {
  id: string;
  name: string;
  description: string;
  base_price: string;
  cover_period: string;
  is_percentage?: boolean;
  is_claimable?: boolean;
  is_inspectable?: boolean;
  is_certificateable?: boolean;
  provider: { id: string; organization_name: string };
  category: { id: string; name: string };
  [key: string]: unknown;
}

export class MyCoverClient {
  private secretKey: string;
  private publicKey?: string;

  constructor(config: MyCoverConfig) {
    this.secretKey = config.secretKey;
    this.publicKey = config.publicKey;
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<T> {
    const url = `${MYCOVER_BASE_URL}${endpoint}`;

    const response = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        'Content-Type': 'application/json',
        ...options.headers,
      },
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      const message = Array.isArray(error.responseText)
        ? error.responseText.join(', ')
        : error.responseText || `Request failed with status ${response.status}`;
      throw new MyCoverError(message, response.status, error);
    }

    return response.json();
  }

  /**
   * Get wallet balance
   */
  async getWalletBalance(): Promise<WalletBalance> {
    const response =
      await this.request<MyCoverResponse<WalletBalance>>('/wallet/balance');
    return response.data;
  }

  /**
   * Initiate an async gadget/laptop insurance purchase (v2 recommended flow).
   */
  async initiateGadgetPurchase(
    params: PurchaseGadgetParams,
    idempotencyKey?: string
  ): Promise<MyCoverInitiateResponse & Partial<MyCoverPolicy>> {
    // MyCover v2 throws a 500 PostgreSQL type error when `reference_id` is sent
    // in the JSON body; use the `x-idempotency-key` header instead and let
    // MyCover return its generated/mapped `reference_id` in the response.
    const {
      reference_id: _omittedReferenceId,
      device_type: rawDeviceType,
      device_make: rawDeviceMake,
      ...rest
    } = params;
    const normalizedMake = normalizeMyCoverDeviceMake(rawDeviceMake);
    const normalizedType = rawDeviceType === 'Others' ? 'Phone' : rawDeviceType;
    const payload = {
      ...rest,
      device_type: normalizedType,
      device_make: normalizedMake,
      bought_for_self: params.bought_for_self ?? true,
      ...(params.imei?.trim()
        ? { imei: params.imei.trim() }
        : { imei: undefined }),
    };
    const headers: Record<string, string> = {};
    if (idempotencyKey) {
      headers['x-idempotency-key'] = idempotencyKey;
    }

    const response = await this.request<
      MyCoverResponse<MyCoverInitiateResponse & Partial<MyCoverPolicy>>
    >('/products/buy/initiate', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    return response.data;
  }

  /**
   * Poll async purchase request status by request_id (or reference).
   */
  async getRequestStatus(
    requestId: string
  ): Promise<MyCoverRequestStatusResponse> {
    const response = await this.request<
      MyCoverResponse<MyCoverRequestStatusResponse>
    >(`/products/requests/status/${encodeURIComponent(requestId)}`);
    return response.data;
  }

  /**
   * Purchase gadget insurance via async v2 initiate + status polling.
   */
  async purchaseGadgetInsurance(
    params: PurchaseGadgetParams,
    options: {
      idempotencyKey?: string;
      pollAttempts?: number;
      pollIntervalMs?: number;
    } = {}
  ): Promise<MyCoverPolicy> {
    const initiated = await this.initiateGadgetPurchase(
      params,
      options.idempotencyKey
    );

    if (initiated.policy) {
      return initiated.policy;
    }

    if (
      typeof initiated.id === 'string' &&
      typeof initiated.policy_number === 'string'
    ) {
      return initiated as unknown as MyCoverPolicy;
    }

    if (initiated.status === 'failed') {
      throw new MyCoverError('MyCover purchase failed during initiation', 400, {
        initiated,
      });
    }

    const requestId = initiated.request_id || initiated.reference_id;
    if (!requestId) {
      throw new MyCoverError(
        'MyCover initiation did not return a request_id or policy',
        502,
        { initiated }
      );
    }

    const pollAttempts = options.pollAttempts ?? 5;
    const pollIntervalMs = options.pollIntervalMs ?? 1500;

    for (let attempt = 0; attempt < pollAttempts; attempt++) {
      if (attempt > 0 && pollIntervalMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
      }

      let statusResult: MyCoverRequestStatusResponse;
      try {
        statusResult = await this.getRequestStatus(requestId);
      } catch (error) {
        throw new MyCoverError(
          'MyCover policy issuance status check failed while processing',
          202,
          {
            requestId,
            referenceId: initiated.reference_id,
            pending: true,
            pollError:
              error instanceof Error ? error.message : 'Status check failed',
          }
        );
      }
      const resolvedPolicy =
        statusResult.policy ?? statusResult.data?.policy ?? undefined;

      if (statusResult.status === 'completed' && resolvedPolicy) {
        return resolvedPolicy;
      }

      if (statusResult.status === 'failed') {
        throw new MyCoverError(
          statusResult.failure_reason || 'MyCover policy issuance failed',
          400,
          { requestId, statusResult }
        );
      }
    }

    throw new MyCoverError('MyCover policy issuance is still processing', 202, {
      requestId,
      referenceId: initiated.reference_id,
      pending: true,
    });
  }

  /**
   * Get a policy by ID
   */
  async getPolicy(policyId: string): Promise<MyCoverPolicy> {
    const response = await this.request<MyCoverResponse<MyCoverPolicy>>(
      `/policies/${policyId}`
    );
    return response.data;
  }

  /**
   * List policies with filters (v2)
   */
  async listPolicies(
    params: ListPoliciesParams = {}
  ): Promise<{ total_result: number; policies: MyCoverPolicy[] }> {
    const searchParams = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) searchParams.set(key, String(value));
    }
    const qs = searchParams.toString();
    const endpoint = qs ? `/policies?${qs}` : '/policies';

    const response =
      await this.request<
        MyCoverResponse<{ total_result: number; policies: MyCoverPolicy[] }>
      >(endpoint);
    return response.data;
  }

  /**
   * Get recent wallet transactions
   */
  async getRecentTransactions(): Promise<unknown[]> {
    const response = await this.request<MyCoverResponse<unknown[]>>(
      '/wallet/recent-transactions'
    );
    return response.data;
  }

  /**
   * List claims with filters (v2)
   */
  async getClaims(
    params: ListClaimsParams = {}
  ): Promise<{ total_result: number; claims: MyCoverClaim[] }> {
    const searchParams = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) searchParams.set(key, String(value));
    }
    const qs = searchParams.toString();
    const endpoint = qs ? `/claims?${qs}` : '/claims';

    const response =
      await this.request<
        MyCoverResponse<{ total_result: number; claims: MyCoverClaim[] }>
      >(endpoint);
    return response.data;
  }

  /**
   * Get a single claim by ID (v2)
   */
  async getClaimById(claimId: string): Promise<{ claim: MyCoverClaim }> {
    const response = await this.request<
      MyCoverResponse<{ claim: MyCoverClaim }>
    >(`/claims/${claimId}`);
    return response.data;
  }

  /**
   * Get a product by ID (v2)
   */
  async getProductById(productId: string): Promise<MyCoverProduct> {
    const response = await this.request<MyCoverResponse<MyCoverProduct>>(
      `/products/${productId}`
    );
    return response.data;
  }

  /**
   * List products with optional category filter (v2)
   */
  async listProducts(
    categoryId?: string
  ): Promise<{ total_count: number; products: MyCoverProduct[] }> {
    const params = new URLSearchParams();
    if (categoryId) params.set('category_id', categoryId);
    const qs = params.toString();
    const endpoint = qs ? `/products/all?${qs}` : '/products/all';

    const response =
      await this.request<
        MyCoverResponse<{ total_count: number; products: MyCoverProduct[] }>
      >(endpoint);
    return response.data;
  }

  /** Product categories (v2) — for dynamic product discovery. */
  async getProductCategories(): Promise<unknown> {
    const response = await this.request<MyCoverResponse<unknown>>(
      '/products/categories'
    );
    return response.data;
  }

  /** All customers on the integration (v2). */
  async listCustomers(
    params: Record<string, string | number> = {}
  ): Promise<unknown> {
    const endpoint = withQuery('/customers', params);
    const response = await this.request<MyCoverResponse<unknown>>(endpoint);
    return response.data;
  }

  /** A single customer's profile (v2). */
  async getCustomerById(customerId: string): Promise<unknown> {
    const response = await this.request<MyCoverResponse<unknown>>(
      `/customers/${encodeURIComponent(customerId)}`
    );
    return response.data;
  }

  /** A customer's purchase history (v2). */
  async getCustomerPurchases(customerId: string): Promise<unknown> {
    const response = await this.request<MyCoverResponse<unknown>>(
      `/customers/${encodeURIComponent(customerId)}/purchases`
    );
    return response.data;
  }

  /** A customer's policy history (v2). */
  async getCustomerPolicies(customerId: string): Promise<unknown> {
    const response = await this.request<MyCoverResponse<unknown>>(
      `/customers/${encodeURIComponent(customerId)}/policies`
    );
    return response.data;
  }

  /** All purchases & renewals (Sales, v2). */
  async listPurchases(
    params: Record<string, string | number> = {}
  ): Promise<unknown> {
    const endpoint = withQuery('/purchases', params);
    const response = await this.request<MyCoverResponse<unknown>>(endpoint);
    return response.data;
  }

  /** A single purchase/renewal record (v2). */
  async getPurchaseById(purchaseId: string): Promise<unknown> {
    const response = await this.request<MyCoverResponse<unknown>>(
      `/purchases/${encodeURIComponent(purchaseId)}`
    );
    return response.data;
  }

  /** Supported gender options (auxiliary, v2). */
  async getGenders(): Promise<unknown> {
    const response =
      await this.request<MyCoverResponse<unknown>>('/utilities/genders');
    return response.data;
  }

  /** Nigerian states & LGAs (auxiliary, v2). */
  async getStates(): Promise<unknown> {
    const response = await this.request<MyCoverResponse<unknown>>(
      `/products/utility/${MYCOVER_STATES_UTILITY_ID}`
    );
    return response.data;
  }

  /** Supported device types utility (v2). */
  async getDeviceTypes(): Promise<unknown> {
    const response = await this.request<MyCoverResponse<unknown>>(
      `/products/utility/${MYCOVER_DEVICE_TYPES_UTILITY_ID}`
    );
    return response.data;
  }

  /** Supported device colors utility (v2). */
  async getDeviceColors(): Promise<unknown> {
    const response = await this.request<MyCoverResponse<unknown>>(
      `/products/utility/${MYCOVER_DEVICE_COLORS_UTILITY_ID}`
    );
    return response.data;
  }

  /**
   * Upload a file (e.g. device photo / claim evidence) and get an `upload_id`
   * to attach to inspectable products (v2). Uses multipart, so it bypasses the
   * JSON `request()` helper.
   */
  async uploadFile(
    file: Blob,
    filename = 'upload'
  ): Promise<{ upload_id: string }> {
    const form = new FormData();
    form.append('file', file, filename);

    let response: Response;
    try {
      response = await fetch(`${MYCOVER_BASE_URL}/uploads/files`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.secretKey}` },
        body: form,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'File upload failed';
      throw new MyCoverError(message, 0, { cause: error });
    }

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new MyCoverError(
        error.responseText || `File upload failed (${response.status})`,
        response.status,
        error
      );
    }

    const json = (await response.json()) as MyCoverResponse<{
      upload_id: string;
    }>;
    return json.data;
  }
}

const MYCOVER_STATES_UTILITY_ID = 'e55de863-7d98-4236-bd61-40328cd7f7fc';
const MYCOVER_DEVICE_TYPES_UTILITY_ID = '4211e856-3ca5-4d8c-9c3c-3d26fdda4ee2';
const MYCOVER_DEVICE_COLORS_UTILITY_ID = '7ebc1db1-b151-4477-b356-3c30855b7e03';

const MYCOVER_COLOR_MAP: [RegExp, string][] = [
  [/black|obsidian|graphite|space\s*black|midnight|titanium\s*black/i, 'Black'],
  [/white|starlight|silver|titanium\s*white|pearl/i, 'White'],
  [/blue|sierra|navy|pacific|cobalt|ultramarine/i, 'Blue'],
  [/gold|champagne|desert/i, 'Gold'],
  [/silver|natural\s*titanium|grey|gray|space\s*gray|slate/i, 'Grey'],
  [/green|alpine|emerald|sage|mint/i, 'Green'],
  [/red|crimson|product/i, 'Red'],
  [/purple|lavender|violet|lilac/i, 'Purple'],
  [/pink|rose/i, 'Pink'],
  [/yellow|amber/i, 'Yellow'],
  [/orange|coral|bronze|copper/i, 'Orange'],
  [/brown/i, 'Brown'],
];

export function normalizeMyCoverDeviceMake(make?: string | null): string {
  const trimmed = (make ?? '').trim();
  if (!trimmed) return 'Apple';
  if (/^hp$/i.test(trimmed)) return 'HP Inc';
  if (/^lg$/i.test(trimmed)) return 'LG Electronics';
  if (/^mi$/i.test(trimmed)) return 'Xiaomi';
  return trimmed.length >= 3 ? trimmed : `${trimmed} Device`;
}

export function normalizeMyCoverDeviceColor(color?: string | null): string {
  const trimmed = color?.trim();
  if (!trimmed) {
    return 'Black';
  }
  for (const [pattern, normalized] of MYCOVER_COLOR_MAP) {
    if (pattern.test(trimmed)) {
      return normalized;
    }
  }
  return trimmed;
}

function withQuery(
  path: string,
  params: Record<string, string | number>
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

export class MyCoverError extends Error {
  status: number;
  details: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'MyCoverError';
    this.status = status;
    this.details = details;
  }
}

/**
 * Estimate insurance premium for UI display.
 *
 * NOTE: This is a UX-only estimate. The actual premium is determined by
 * MyCover at purchase time and returned in the response `amount` field.
 * Always persist the response `amount`, never this estimate.
 */
export function estimateInsurancePremium(itemValue: number): {
  estimated: number;
  range: { min: number; max: number };
} {
  const rate = 0.05; // Gadget Cover V2 is 5%

  return {
    estimated: Math.round(itemValue * rate),
    range: {
      min: Math.round(itemValue * rate),
      max: Math.round(itemValue * rate),
    },
  };
}

/**
 * Create MyCover client instance from environment variables
 */
export function createMyCoverClient(): MyCoverClient | null {
  const secretKey = getMyCoverSecretKey();
  const publicKey = getMyCoverPublicKey();

  if (!secretKey) {
    console.warn('MyCover.ai: MYCOVER_SECRET_KEY not configured');
    return null;
  }

  return new MyCoverClient({ secretKey, publicKey });
}

// Type exports for use in other modules
export type {
  ListClaimsParams,
  ListPoliciesParams,
  MyCoverClaim,
  MyCoverConfig,
  MyCoverProduct,
  MyCoverResponse,
  WalletBalance,
};

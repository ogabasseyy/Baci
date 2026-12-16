/**
 * MyCover.ai Insurance API Client (v2)
 *
 * Provides gadget insurance (device protection) for e-commerce orders.
 * Documentation: https://docs.mycover.ai
 */

import {
  getMyCoverPublicKey,
  getMyCoverSecretKey,
} from '@/lib/insurance/config';
import {
  estimateInsurancePremium,
  MYCOVER_BASE_URL,
  MYCOVER_DEVICE_COLORS_UTILITY_ID,
  MYCOVER_DEVICE_TYPES_UTILITY_ID,
  MYCOVER_PRODUCTS,
  MYCOVER_STATES_UTILITY_ID,
  normalizeMyCoverDeviceColor,
  normalizeMyCoverDeviceMake,
} from './mycover-products';
import {
  computeMyCoverPrice,
  initiateMyCoverGadgetPurchase,
  purchaseMyCoverGadgetInsurance,
  renewMyCoverPolicy,
  uploadMyCoverFile,
  withQuery,
} from './mycover-purchase';
import {
  type ComputeMyCoverPriceParams,
  type ListClaimsParams,
  type ListPoliciesParams,
  type MyCoverClaim,
  type MyCoverComputePriceResponse,
  type MyCoverConfig,
  MyCoverError,
  type MyCoverInitiateResponse,
  type MyCoverPolicy,
  type MyCoverProduct,
  type MyCoverRenewalResponse,
  type MyCoverRequestStatusResponse,
  type MyCoverResponse,
  type PurchaseGadgetParams,
  type RenewMyCoverPolicyParams,
  type WalletBalance,
} from './mycover-types';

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

  private async requestData<T>(endpoint: string): Promise<T> {
    const response = await this.request<MyCoverResponse<T>>(endpoint);
    return response.data;
  }

  /** Get wallet balance */
  getWalletBalance(): Promise<WalletBalance> {
    return this.requestData<WalletBalance>('/wallet/balance');
  }

  /** Initiate an async gadget/laptop insurance purchase (v2 recommended flow). */
  initiateGadgetPurchase(
    params: PurchaseGadgetParams,
    idempotencyKey?: string
  ): Promise<MyCoverInitiateResponse & Partial<MyCoverPolicy>> {
    return initiateMyCoverGadgetPurchase(
      (endpoint, opts) => this.request(endpoint, opts),
      params,
      idempotencyKey
    );
  }

  /** Poll async purchase request status by request_id (or reference). */
  getRequestStatus(requestId: string): Promise<MyCoverRequestStatusResponse> {
    return this.requestData<MyCoverRequestStatusResponse>(
      `/products/requests/status/${encodeURIComponent(requestId)}`
    );
  }

  /** Purchase gadget insurance via async v2 initiate + status polling. */
  purchaseGadgetInsurance(
    params: PurchaseGadgetParams,
    options: {
      idempotencyKey?: string;
      pollAttempts?: number;
      pollIntervalMs?: number;
    } = {}
  ): Promise<MyCoverPolicy> {
    return purchaseMyCoverGadgetInsurance(
      (endpoint, opts) => this.request(endpoint, opts),
      (requestId) => this.getRequestStatus(requestId),
      params,
      options
    );
  }

  /** Get a policy by ID */
  getPolicy(policyId: string): Promise<MyCoverPolicy> {
    return this.requestData<MyCoverPolicy>(`/policies/${policyId}`);
  }

  /** List policies with filters (v2) */
  listPolicies(
    params: ListPoliciesParams = {}
  ): Promise<{ total_result: number; policies: MyCoverPolicy[] }> {
    return this.requestData<{
      total_result: number;
      policies: MyCoverPolicy[];
    }>(withQuery('/policies', params));
  }

  /** Get recent wallet transactions */
  getRecentTransactions(): Promise<unknown[]> {
    return this.requestData<unknown[]>('/wallet/recent-transactions');
  }

  /** List claims with filters (v2) */
  getClaims(
    params: ListClaimsParams = {}
  ): Promise<{ total_result: number; claims: MyCoverClaim[] }> {
    return this.requestData<{ total_result: number; claims: MyCoverClaim[] }>(
      withQuery('/claims', params)
    );
  }

  /** Get a single claim by ID (v2) */
  getClaimById(claimId: string): Promise<{ claim: MyCoverClaim }> {
    return this.requestData<{ claim: MyCoverClaim }>(`/claims/${claimId}`);
  }

  /** Get a product by ID (v2) */
  getProductById(productId: string): Promise<MyCoverProduct> {
    return this.requestData<MyCoverProduct>(`/products/${productId}`);
  }

  /** List products with optional category filter (v2) */
  listProducts(
    categoryId?: string
  ): Promise<{ total_count: number; products: MyCoverProduct[] }> {
    return this.requestData<{
      total_count: number;
      products: MyCoverProduct[];
    }>(withQuery('/products/all', { category_id: categoryId }));
  }

  /** Product categories (v2) */
  getProductCategories(): Promise<unknown> {
    return this.requestData('/products/categories');
  }

  /** All customers on the integration (v2). */
  listCustomers(
    params: Record<string, string | number> = {}
  ): Promise<unknown> {
    return this.requestData(withQuery('/customers', params));
  }

  /** A single customer's profile (v2). */
  getCustomerById(customerId: string): Promise<unknown> {
    return this.requestData(`/customers/${encodeURIComponent(customerId)}`);
  }

  /** A customer's purchase history (v2). */
  getCustomerPurchases(customerId: string): Promise<unknown> {
    return this.requestData(
      `/customers/${encodeURIComponent(customerId)}/purchases`
    );
  }

  /** A customer's policy history (v2). */
  getCustomerPolicies(customerId: string): Promise<unknown> {
    return this.requestData(
      `/customers/${encodeURIComponent(customerId)}/policies`
    );
  }

  /** All purchases & renewals (Sales, v2). */
  listPurchases(
    params: Record<string, string | number> = {}
  ): Promise<unknown> {
    return this.requestData(withQuery('/purchases', params));
  }

  /** A single purchase/renewal record (v2). */
  getPurchaseById(purchaseId: string): Promise<unknown> {
    return this.requestData(`/purchases/${encodeURIComponent(purchaseId)}`);
  }

  /** Supported gender options (auxiliary, v2). */
  getGenders(): Promise<unknown> {
    return this.requestData('/utilities/genders');
  }

  /** Nigerian states & LGAs (auxiliary, v2). */
  getStates(): Promise<unknown> {
    return this.requestData(`/products/utility/${MYCOVER_STATES_UTILITY_ID}`);
  }

  /** Supported device types utility (v2). */
  getDeviceTypes(): Promise<unknown> {
    return this.requestData(
      `/products/utility/${MYCOVER_DEVICE_TYPES_UTILITY_ID}`
    );
  }

  /** Supported device colors utility (v2). */
  getDeviceColors(): Promise<unknown> {
    return this.requestData(
      `/products/utility/${MYCOVER_DEVICE_COLORS_UTILITY_ID}`
    );
  }

  /** Upload a file and get an `upload_id` to attach to inspectable products. */
  uploadFile(file: Blob, filename = 'upload'): Promise<{ upload_id: string }> {
    return uploadMyCoverFile(this.secretKey, file, filename);
  }
  /** Quote policy pricing or renewal via `/products/compute-price`. */
  computePrice(
    p: ComputeMyCoverPriceParams
  ): Promise<MyCoverComputePriceResponse> {
    return computeMyCoverPrice((e, o) => this.request(e, o), p);
  }
  /** Renew a policy via `POST /products/renew/:policy_id`. */
  renewPolicy(
    id: string,
    p: RenewMyCoverPolicyParams = {},
    key?: string
  ): Promise<MyCoverRenewalResponse & Partial<MyCoverPolicy>> {
    return renewMyCoverPolicy((e, o) => this.request(e, o), id, p, key);
  }
}

/** Create MyCover client instance from environment variables */
export function createMyCoverClient(): MyCoverClient | null {
  const secretKey = getMyCoverSecretKey();
  const publicKey = getMyCoverPublicKey();
  if (!secretKey) {
    console.warn('MyCover.ai: MYCOVER_SECRET_KEY not configured');
    return null;
  }
  return new MyCoverClient({ secretKey, publicKey });
}

export type {
  ComputeMyCoverPriceParams,
  ListClaimsParams,
  ListPoliciesParams,
  MyCoverClaim,
  MyCoverComputePriceResponse,
  MyCoverConfig,
  MyCoverInitiateResponse,
  MyCoverPolicy,
  MyCoverProduct,
  MyCoverProductConfig,
  MyCoverRenewalResponse,
  MyCoverRequestStatusResponse,
  MyCoverResponse,
  PurchaseGadgetParams,
  RenewMyCoverPolicyParams,
  WalletBalance,
} from './mycover-types';
export {
  estimateInsurancePremium,
  MYCOVER_PRODUCTS,
  MyCoverError,
  normalizeMyCoverDeviceColor,
  normalizeMyCoverDeviceMake,
};

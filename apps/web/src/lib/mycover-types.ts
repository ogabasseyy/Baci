export interface MyCoverProductConfig {
  name: string;
  providerName: string;
  minAmount: number;
  rate?: number;
  fixedPremium?: number;
  category: 'gadget' | 'laptop';
}

export interface MyCoverConfig {
  secretKey: string;
  publicKey?: string;
}

export interface PurchaseGadgetParams {
  product_id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone_number: string;
  gender: 'Male' | 'Female';
  date_of_birth: string;
  address: string;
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
  device_purchase_date: string;
  image_url: string;
  value: number;
  bought_for_self?: boolean;
  reference_id?: string;
}

export interface MyCoverPolicy {
  id: string;
  policy_number: string;
  is_active: boolean;
  customer_id: string;
  distributor_id?: string;
  start_date: string;
  expiration_date: string;
  amount: string;
  purchase_id: string;
  product_id: string;
  provider_id: string;
  certificate_url: string | null;
  meta?: { policy_number?: string };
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

export interface MyCoverResponse<T> {
  responseCode: number;
  responseText: string;
  data: T;
}

export interface WalletBalance {
  balance: string;
  commission_balance: string;
}

export interface ListPoliciesParams {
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

export interface ListClaimsParams {
  page?: number;
  limit?: number;
  status?: string;
  type?: string;
  start_date?: string;
  end_date?: string;
  customer_id?: string;
  search?: string;
}

export interface MyCoverClaim {
  id: string;
  [key: string]: unknown;
}

export interface MyCoverProduct {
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

export interface ComputeMyCoverPriceParams {
  product_id: string;
  policy_id?: string;
  value?: number;
  [key: string]: unknown;
}

export interface MyCoverComputePriceResponse {
  amount?: number | string;
  premium?: number | string;
  total?: number | string;
  [key: string]: unknown;
}

export interface RenewMyCoverPolicyParams {
  policy_number?: string;
  product_id?: string;
  value?: number;
  [key: string]: unknown;
}

export interface MyCoverRenewalResponse {
  request_id?: string;
  reference_id?: string;
  status?: 'processing' | 'completed' | 'failed';
  policy?: MyCoverPolicy;
  expiration_date?: string;
  certificate_url?: string | null;
  amount?: number | string;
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

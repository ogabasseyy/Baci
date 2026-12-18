import type { ActivatableAssuranceItemDto } from '@/lib/insurance/customer-insurance-data';

export interface PolicyItemsInsured {
  imei?: string | null;
  serial_number?: string | null;
  product_id?: string | null;
  product_name?: string | null;
  [key: string]: unknown;
}

export interface Policy {
  id: string;
  mycoverPolicyId?: string | null;
  policyNumber: string;
  provider: string;
  status: 'active' | 'expired' | 'pending' | 'processing' | 'failed';
  startDate: string;
  expiryDate: string;
  premium: number;
  coverage: number;
  itemsInsured: PolicyItemsInsured | null;
  claimStatus: string;
  claimId?: string | null;
  claimStage?: string | null;
  claimProgress?: string | null;
  claimComment?: string | null;
  certificateUrl?: string;
  claimLink?: string | null;
  inspectionLink?: string | null;
  inspectionStatus?: string | null;
  mycoverProductId?: string | null;
  source?: string | null;
  orderDelivered?: boolean;
  customer_email?: string;
  customer_name?: string | null;
  customer_phone?: string | null;
}

export interface PolicyFetchResult {
  policy: Policy | null;
  activatableItems?: ActivatableAssuranceItemDto[];
  mycoverPublicKey?: string | null;
  error: string;
}

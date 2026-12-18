export interface InsurancePolicyDbRow {
  id: string;
  order_id?: string | null;
  order_item_id?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  mycover_request_id?: string | null;
  mycover_policy_id?: string | null;
  mycover_policy_number: string | null;
  mycover_product_id?: string | null;
  claim_id?: string | null;
  customer_email?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  status: string | null;
  source?: string | null;
  policy_start_date: string | null;
  policy_expiry_date: string | null;
  premium_amount: number;
  coverage_amount: number;
  items_insured: unknown;
  claim_status: string | null;
  claim_stage?: string | null;
  claim_progress?: string | null;
  claim_comment?: string | null;
  certificate_url: string | null;
  provider_name: string | null;
  policy_type: string | null;
  claim_link?: string | null;
  inspection_link?: string | null;
  inspection_status?: string | null;
  activation_failure_reason?: string | null;
}

export interface CustomerInsurancePolicyDto {
  id: string;
  orderId: string | null;
  orderItemId: string | null;
  orderNumber: string | null;
  policyType: string;
  mycoverProductId: string | null;
  mycoverPolicyId?: string | null;
  claimId?: string | null;
  customerEmail?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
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

export interface ActivatableAssuranceItemDto {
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

export interface EligibleOrderForActivation {
  id: string;
  order_number?: string | null;
  payment_status?: string | null;
  shipping_status?: string | null;
  delivered_at?: string | null;
  created_at?: string | null;
  fulfillment_details?: unknown;
  order_items?: Array<{
    id: string;
    product_id?: string | null;
    name: string;
    variant_name?: string | null;
    price: number;
    has_assurance?: boolean | null;
    assurance_fee?: number | null;
    image_url?: string | null;
    fulfillment_data?: Record<string, unknown> | null;
  }>;
}

export interface ProductAssuranceMetadata {
  category?: string | null;
  brand?: string | null;
}

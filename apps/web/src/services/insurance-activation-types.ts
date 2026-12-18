export class InsuranceActivationError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 400, code = 'ACTIVATION_ERROR') {
    super(message);
    this.name = 'InsuranceActivationError';
    this.status = status;
    this.code = code;
  }
}

export interface ActivateInsuranceResult {
  policyId: string;
  status: 'active' | 'processing' | 'failed';
  policyNumber: string | null;
  inspectionLink: string | null;
  claimLink: string | null;
  failureReason?: string | null;
  alreadyExisted: boolean;
}

export interface OrderRow {
  id: string;
  merchant_id: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  shipping_address: { address?: string } | null;
  fulfillment_details: unknown;
  payment_status: string | null;
  shipping_status: string | null;
  delivered_at: string | null;
  created_at: string | null;
  order_items: Array<{
    id: string;
    product_id: string | null;
    name: string;
    variant_name: string | null;
    has_assurance: boolean | null;
    assurance_plan_id?: string | null;
    assurance_fee: number | null;
    price: number;
    quantity: number;
    image_url: string | null;
    fulfillment_data: Record<string, unknown> | null;
  }>;
}

export interface ClaimRpcResult {
  already_exists: boolean;
  policy_id: string;
  status: string;
  mycover_reference_id: string | null;
  mycover_request_id: string | null;
  mycover_policy_id?: string | null;
  inspection_link: string | null;
  claim_link: string | null;
}

export interface PreparedActivationContext {
  order: OrderRow;
  item: OrderRow['order_items'][number];
  productId: string;
  providerName: string;
  coverageAmount: number;
  insuredValue: number;
  isLaptop: boolean;
  resolvedImei: string | undefined;
  resolvedSerial: string | undefined;
  resolvedDeviceType: 'Phone' | 'Laptop' | 'Others';
  resolvedMake: string;
  resolvedModel: string;
  resolvedColor: string;
  itemsInsured: Record<string, unknown>;
}

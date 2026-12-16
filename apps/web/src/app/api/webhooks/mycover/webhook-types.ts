import type { MyCoverWebhookPayload } from '@/schemas/mycover-webhook';

export const POLICY_WEBHOOK_RETURN_COLUMNS =
  'id, order_id, merchant_id, customer_id, customer_email, customer_name, mycover_policy_number, policy_expiry_date, certificate_url, inspection_status, inspection_link, claim_id, claim_link, items_insured';

export type MyCoverPolicyLookup = {
  column:
    | 'mycover_policy_id'
    | 'mycover_purchase_id'
    | 'mycover_reference_id'
    | 'mycover_provider_reference_id'
    | 'mycover_request_id';
  value: string;
};

export type MyCoverUpdatedPolicy = {
  id: string;
  order_id?: string | null;
  merchant_id?: string | null;
  customer_id?: string | null;
  customer_email?: string | null;
  customer_name?: string | null;
  mycover_policy_number?: string | null;
  policy_expiry_date?: string | null;
  certificate_url?: string | null;
  inspection_status?: string | null;
  inspection_link?: string | null;
  claim_id?: string | null;
  claim_link?: string | null;
  items_insured?: unknown;
};

export type MyCoverPolicyInspectionState = {
  status?: string | null;
  inspection_link?: string | null;
  inspection_status?: string | null;
  policy_expiry_date?: string | null;
};

export type MyCoverWebhookData = MyCoverWebhookPayload['data'];
export type MyCoverWebhookEvent = MyCoverWebhookPayload['event'];

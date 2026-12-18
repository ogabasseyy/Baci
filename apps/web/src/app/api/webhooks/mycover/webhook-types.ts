import type { MyCoverWebhookPayload } from '@/schemas/mycover-webhook';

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
};

export type MyCoverPolicyInspectionState = {
  status?: string | null;
  inspection_link?: string | null;
  inspection_status?: string | null;
  policy_expiry_date?: string | null;
  last_renewal_status?: string | null;
  last_renewal_request_id?: string | null;
};

export type MyCoverWebhookData = MyCoverWebhookPayload['data'];
export type MyCoverWebhookEvent = MyCoverWebhookPayload['event'];

import { getMyCoverPublicKey } from '@/env';
import { getMerchantSafe } from '@/lib/cached-data';
import {
  buildActivatableAssuranceItems,
  type EligibleOrderForActivation,
  loadProductAssuranceMetadata,
} from '@/lib/insurance/customer-insurance-data';
import { createClient } from '@/lib/supabase/server';
import { insuranceOrderIdParamSchema } from '@/schemas/insurance-route-params';
import { InsurancePolicyClient } from './insurance-policy-client';
import type { Policy, PolicyFetchResult } from './insurance-policy-types';

interface InsurancePolicyPageProps {
  params: Promise<{ orderId: string; slug: string }>;
}

interface PolicyRow {
  id: string;
  mycover_policy_number: string | null;
  mycover_product_id?: string | null;
  status: Policy['status'];
  policy_start_date: string;
  policy_expiry_date: string;
  premium_amount: number;
  coverage_amount: number;
  items_insured: Policy['itemsInsured'];
  claim_status: string | null;
  claim_stage: string | null;
  claim_progress: string | null;
  claim_comment: string | null;
  certificate_url: string | null;
  provider_name: string | null;
  claim_link: string | null;
  inspection_link: string | null;
  inspection_status: string | null;
}

/**
 * Canonicalize the stored claim status at the Policy boundary so every consumer
 * (resolveInsuranceCta, the UI badge) sees the same contract — padded or
 * differently-cased sentinels like ' none ' / 'NONE' collapse to 'None'.
 */
function normalizeClaimStatus(raw: string | null): string {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed.toLowerCase() === 'none') return 'None';
  return trimmed;
}

function mapPolicy(row: PolicyRow, orderDelivered: boolean): Policy {
  return {
    certificateUrl: row.certificate_url ?? undefined,
    claimComment: row.claim_comment ?? null,
    claimLink: row.claim_link ?? null,
    claimProgress: row.claim_progress ?? null,
    claimStage: row.claim_stage ?? null,
    claimStatus: normalizeClaimStatus(row.claim_status),
    coverage: row.coverage_amount,
    expiryDate: row.policy_expiry_date,
    id: row.id,
    inspectionLink: row.inspection_link ?? null,
    inspectionStatus: row.inspection_status ?? null,
    itemsInsured: row.items_insured ?? null,
    mycoverProductId: row.mycover_product_id ?? null,
    orderDelivered,
    policyNumber: row.mycover_policy_number ?? '',
    premium: row.premium_amount,
    provider: row.provider_name || 'Sovereign Trust Insurance Plc',
    startDate: row.policy_start_date,
    status: row.status,
  };
}

async function fetchPolicyForOrder(
  orderId: string,
  storefrontIdentifier: string
): Promise<PolicyFetchResult> {
  const orderIdResult = insuranceOrderIdParamSchema.safeParse(orderId);
  if (!orderIdResult.success) {
    return {
      policy: null,
      error: 'No active insurance policy found for this order.',
    };
  }
  const scopedOrderId = orderIdResult.data;

  try {
    const supabase = await createClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { policy: null, error: 'Unauthorized' };
    }

    const merchant = await getMerchantSafe(storefrontIdentifier);
    if (!merchant?.is_published) {
      return {
        policy: null,
        error: 'No active insurance policy found for this order.',
      };
    }

    // The policies read depends only on `scopedOrderId`, so fetch it
    // concurrently with the customer lookup. The order ownership check below
    // still gates what we return, so nothing is disclosed before authorization.
    const [
      { data: customer, error: customerError },
      { data: policies, error: policyError },
    ] = await Promise.all([
      supabase
        .from('customers')
        .select('id')
        .eq('merchant_id', merchant.id)
        .eq('user_id', user.id)
        .maybeSingle<{ id: string }>(),
      supabase
        .from('order_insurance_policies')
        .select(
          'id, mycover_policy_number, mycover_product_id, status, policy_start_date, policy_expiry_date, premium_amount, coverage_amount, items_insured, claim_status, claim_stage, claim_progress, claim_comment, certificate_url, provider_name, claim_link, inspection_link, inspection_status'
        )
        .eq('order_id', scopedOrderId)
        // Deterministically pick the most recent policy — an order can
        // accumulate multiple rows (e.g. a voided policy alongside a new one),
        // and `policies[0]` would otherwise depend on default DB ordering.
        .order('created_at', { ascending: false })
        .limit(1),
    ]);

    if (customerError) {
      return { policy: null, error: 'Failed to fetch customer account' };
    }
    if (!customer) {
      return {
        policy: null,
        error: 'No active insurance policy found for this order.',
      };
    }

    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select('shipping_status')
      .eq('id', scopedOrderId)
      .eq('merchant_id', merchant.id)
      .eq('customer_id', customer.id)
      .maybeSingle<{ shipping_status: string | null }>();

    if (orderError) {
      return { policy: null, error: 'Failed to fetch order delivery status' };
    }
    if (!order) {
      return {
        policy: null,
        error: 'No active insurance policy found for this order.',
      };
    }

    if (policyError) {
      return { policy: null, error: 'Failed to fetch policies' };
    }
    if (!policies || policies.length === 0) {
      const { data: orderForActivation } = await supabase
        .from('orders')
        .select(`
          id, order_number, payment_status, shipping_status, delivered_at, created_at, fulfillment_details,
          order_items (
            id, product_id, name, variant_name, price, has_assurance, assurance_fee, image_url, fulfillment_data
          )
        `)
        .eq('id', scopedOrderId)
        .maybeSingle();

      const typedOrder =
        orderForActivation as unknown as EligibleOrderForActivation | null;
      const productMetaById = typedOrder
        ? await loadProductAssuranceMetadata(supabase, [typedOrder])
        : undefined;
      const activatableItems = typedOrder
        ? buildActivatableAssuranceItems([typedOrder], [], productMetaById)
        : [];

      if (activatableItems.length > 0) {
        return {
          policy: null,
          activatableItems,
          mycoverPublicKey: getMyCoverPublicKey() ?? null,
          error: '',
        };
      }

      return {
        policy: null,
        error: 'No active insurance policy found for this order.',
      };
    }

    const orderDelivered =
      order.shipping_status === 'delivered' ||
      order.shipping_status === 'completed';

    return {
      // The viewer is the authenticated owner of this order, so their account
      // email is the right value to pre-fill the SDK claim fallback with.
      policy: {
        ...mapPolicy(policies[0] as PolicyRow, orderDelivered),
        customer_email: user.email ?? undefined,
      },
      mycoverPublicKey: getMyCoverPublicKey() ?? null,
      error: '',
    };
  } catch (error) {
    console.error('Failed to fetch insurance policy', error);
    return {
      policy: null,
      error: 'Internal server error',
    };
  }
}

export default async function InsurancePolicyPage({
  params,
}: InsurancePolicyPageProps) {
  const { orderId, slug } = await params;
  const initialResult = await fetchPolicyForOrder(orderId, slug);

  return <InsurancePolicyClient initialResult={initialResult} />;
}

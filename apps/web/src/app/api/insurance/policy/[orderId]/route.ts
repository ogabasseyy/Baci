import { type NextRequest, NextResponse } from 'next/server';
import {
  getMyCoverGadgetProductId,
  getMyCoverPublicKey,
  isMyCoverTestMode,
} from '@/env';
import { authenticateApiRequest } from '@/lib/api-auth';
import {
  buildActivatableAssuranceItems,
  type EligibleOrderForActivation,
  type InsurancePolicyDbRow,
  isOrderDeliveredStatus,
  loadProductAssuranceMetadata,
  mapPolicyToCustomerDto,
} from '@/lib/insurance/customer-insurance-data';
import { signSdkClaimToken } from '@/lib/insurance/sdk-claim-token';
import { orderPolicyRouteParamsSchema } from '@/schemas/insurance-route-params';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ orderId: string }> }
) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { supabase, user } = auth;

    const routeParams = orderPolicyRouteParamsSchema.safeParse(await params);
    if (!routeParams.success) {
      return NextResponse.json({ error: 'Invalid order id' }, { status: 400 });
    }
    const { orderId } = routeParams.data;

    // The policies read depends only on `orderId`, so fetch it concurrently
    // with the customer lookup. We still gate the response on the order
    // ownership check below, so nothing is disclosed before authorization.
    const [
      { data: customers, error: customerError },
      { data: policies, error: policiesError },
    ] = await Promise.all([
      supabase.from('customers').select('id').eq('user_id', user.id),
      supabase
        .from('order_insurance_policies')
        .select(
          'id, order_id, order_item_id, customer_email, mycover_policy_number, mycover_product_id, status, source, policy_start_date, policy_expiry_date, premium_amount, coverage_amount, items_insured, claim_status, claim_stage, claim_progress, claim_comment, certificate_url, provider_name, policy_type, claim_link, inspection_link, inspection_status, activation_failure_reason'
        )
        .eq('order_id', orderId),
    ]);

    if (customerError) {
      return NextResponse.json(
        { error: 'Failed to fetch customer context' },
        { status: 500 }
      );
    }

    const customerIds = (customers ?? [])
      .map((customer) => customer.id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);

    if (customerIds.length === 0) {
      return NextResponse.json({
        found: false,
        policies: [],
      });
    }

    // Verify this session can read the order through RLS before returning any
    // policy metadata or hosted claim/inspection links.
    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select(`
        id, order_number, shipping_status, payment_status, customer_id,
        delivered_at, created_at, fulfillment_details,
        order_items (
          id, product_id, name, variant_name, price, has_assurance, assurance_fee, image_url, fulfillment_data
        )
      `)
      .eq('id', orderId)
      .in('customer_id', customerIds)
      .maybeSingle();

    if (orderError) {
      return NextResponse.json(
        { error: 'Failed to fetch order delivery status' },
        { status: 500 }
      );
    }

    if (!order) {
      return NextResponse.json({
        found: false,
        policies: [],
      });
    }

    if (policiesError) {
      return NextResponse.json(
        { error: 'Failed to fetch policies' },
        { status: 500 }
      );
    }

    const typedOrder = order as unknown as EligibleOrderForActivation;
    const typedPolicies = (policies ?? []) as unknown as InsurancePolicyDbRow[];
    const orderDelivered = isOrderDeliveredStatus(typedOrder.shipping_status);
    const productMetaById = await loadProductAssuranceMetadata(supabase, [
      typedOrder,
    ]);
    const activatableItems = buildActivatableAssuranceItems(
      [typedOrder],
      typedPolicies,
      productMetaById
    );

    if (typedPolicies.length === 0 && activatableItems.length === 0) {
      return NextResponse.json({
        found: false,
        policies: [],
      });
    }

    return NextResponse.json({
      found: true,
      orderDelivered,
      mycoverPublicKey: getMyCoverPublicKey() ?? null,
      isTestMode: isMyCoverTestMode(),
      activatableItems,
      policies: typedPolicies.map((policy) => {
        const statusLower = String(policy.status ?? '').toLowerCase();
        const canClaim = statusLower !== 'expired' && statusLower !== 'failed';
        const sdkClaimToken = canClaim
          ? signSdkClaimToken({
              productId:
                policy.mycover_product_id || getMyCoverGadgetProductId(),
              policyNumber: policy.mycover_policy_number,
              email: policy.customer_email || user.email || null,
            })
          : null;
        return mapPolicyToCustomerDto(policy, {
          orderDelivered,
          orderNumber: typedOrder.order_number ?? null,
          sdkClaimToken,
        });
      }),
    });
  } catch (_error: unknown) {
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

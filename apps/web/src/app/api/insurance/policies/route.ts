import { type NextRequest, NextResponse } from 'next/server';
import { getMyCoverPublicKey, isMyCoverTestMode } from '@/env';
import { authenticateApiRequest } from '@/lib/api-auth';
import {
  buildActivatableAssuranceItems,
  type EligibleOrderForActivation,
  type InsurancePolicyDbRow,
  isOrderDeliveredStatus,
  mapPolicyToCustomerDto,
} from '@/lib/insurance/customer-insurance-data';
import { logger } from '@/lib/logger';

const POLICY_SELECT_COLUMNS =
  'id, order_id, order_item_id, mycover_policy_number, mycover_product_id, status, source, policy_start_date, policy_expiry_date, premium_amount, coverage_amount, items_insured, claim_status, claim_stage, claim_progress, claim_comment, certificate_url, provider_name, policy_type, claim_link, inspection_link, inspection_status, activation_failure_reason';

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { supabase, user } = auth;
    const merchantId = request.nextUrl.searchParams.get('merchantId')?.trim();

    // Best-effort link any imported MyCover policies matching this user's
    // verified email before querying customer policies.
    const { error: linkError } = await supabase.rpc(
      'link_customer_legacy_insurance_policies',
      merchantId ? { p_merchant_id: merchantId } : {}
    );
    if (linkError) {
      logger.warn({
        message: 'Failed to link legacy insurance policies for customer',
        error: linkError,
        userId: user.id,
      });
    }

    let customersQuery = supabase
      .from('customers')
      .select('id, merchant_id')
      .eq('user_id', user.id);
    if (merchantId) {
      customersQuery = customersQuery.eq('merchant_id', merchantId);
    }
    const { data: customers, error: customerError } = await customersQuery;

    if (customerError) {
      return NextResponse.json(
        { error: 'Failed to fetch customer context' },
        { status: 500 }
      );
    }

    const customerIds = (customers ?? [])
      .map((row) => row.id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);

    if (customerIds.length === 0) {
      return NextResponse.json({
        policies: [],
        activatableItems: [],
        mycoverPublicKey: getMyCoverPublicKey() ?? null,
        isTestMode: isMyCoverTestMode(),
      });
    }

    let ordersQuery = supabase
      .from('orders')
      .select(`
        id, order_number, payment_status, shipping_status, delivered_at, created_at, fulfillment_details,
        order_items (
          id, product_id, name, variant_name, price, has_assurance, assurance_fee, image_url, fulfillment_data
        )
      `)
      .in('customer_id', customerIds)
      .order('created_at', { ascending: false });

    if (merchantId) {
      ordersQuery = ordersQuery.eq('merchant_id', merchantId);
    }

    const { data: orders, error: ordersError } = await ordersQuery;

    if (ordersError) {
      return NextResponse.json(
        { error: 'Failed to load orders' },
        { status: 500 }
      );
    }

    const typedOrders = (orders ??
      []) as unknown as EligibleOrderForActivation[];
    const orderIds = typedOrders
      .map((order) => order.id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);

    let policiesQuery = supabase
      .from('order_insurance_policies')
      .select(POLICY_SELECT_COLUMNS)
      .order('created_at', { ascending: false });

    policiesQuery =
      orderIds.length > 0
        ? policiesQuery.or(
            `customer_id.in.(${customerIds.join(',')}),order_id.in.(${orderIds.join(',')})`
          )
        : policiesQuery.in('customer_id', customerIds);

    if (merchantId) {
      policiesQuery = policiesQuery.eq('merchant_id', merchantId);
    }

    const { data: policyRows, error: policiesError } = await policiesQuery;

    if (policiesError) {
      return NextResponse.json(
        { error: 'Failed to load assurance policies' },
        { status: 500 }
      );
    }

    const typedPolicies = (policyRows ??
      []) as unknown as InsurancePolicyDbRow[];

    const orderMetaById = new Map<
      string,
      { orderNumber: string | null; delivered: boolean }
    >();
    for (const order of typedOrders) {
      orderMetaById.set(order.id, {
        orderNumber: order.order_number ?? null,
        delivered: isOrderDeliveredStatus(order.shipping_status),
      });
    }

    const policies = typedPolicies.map((policy) => {
      const orderMeta = policy.order_id
        ? orderMetaById.get(policy.order_id)
        : undefined;
      return mapPolicyToCustomerDto(policy, {
        orderDelivered: policy.order_id
          ? (orderMeta?.delivered ?? false)
          : true,
        orderNumber: orderMeta?.orderNumber ?? null,
      });
    });

    const activatableItems = buildActivatableAssuranceItems(
      typedOrders,
      typedPolicies
    );

    return NextResponse.json({
      policies,
      activatableItems,
      mycoverPublicKey: getMyCoverPublicKey() ?? null,
      isTestMode: isMyCoverTestMode(),
    });
  } catch (error) {
    logger.error({
      message: 'Unexpected error in GET /api/insurance/policies',
      error,
    });
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

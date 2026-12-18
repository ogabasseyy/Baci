import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/api-auth';
import { getMyCoverPublicKey, isMyCoverTestMode } from '@/lib/insurance/config';
import {
  buildActivatableAssuranceItems,
  type EligibleOrderForActivation,
  type InsurancePolicyDbRow,
  isOrderDeliveredStatus,
  loadProductAssuranceMetadata,
  mapPolicyToCustomerDto,
} from '@/lib/insurance/customer-insurance-data';
import { mintSdkClaimTokenForPolicy } from '@/lib/insurance/sdk-claim-token';
import { logger } from '@/lib/logger';
import { insurancePoliciesQuerySchema } from '@/schemas/insurance-route-params';

const POLICY_SELECT_COLUMNS =
  'id, order_id, order_item_id, created_at, updated_at, customer_email, customer_name, customer_phone, mycover_request_id, mycover_policy_id, mycover_policy_number, mycover_product_id, claim_id, status, source, policy_start_date, policy_expiry_date, premium_amount, coverage_amount, items_insured, claim_status, claim_stage, claim_progress, claim_comment, certificate_url, provider_name, policy_type, claim_link, inspection_link, inspection_status, activation_failure_reason';

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { supabase, user } = auth;
    const parsedQuery = insurancePoliciesQuerySchema.safeParse({
      merchantId: request.nextUrl.searchParams.get('merchantId') ?? undefined,
    });
    if (!parsedQuery.success) {
      return NextResponse.json(
        { error: 'Invalid merchantId' },
        { status: 400 }
      );
    }
    const merchantId = parsedQuery.data.merchantId;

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

    const fetchPoliciesByColumn = (
      column: 'customer_id' | 'order_id',
      ids: string[]
    ) => {
      let query = supabase
        .from('order_insurance_policies')
        .select(POLICY_SELECT_COLUMNS)
        .in(column, ids)
        .order('created_at', { ascending: false });

      if (merchantId) {
        query = query.eq('merchant_id', merchantId);
      }

      return query;
    };

    const [byCustomerResult, byOrderResult, productMetaById] =
      await Promise.all([
        fetchPoliciesByColumn('customer_id', customerIds),
        orderIds.length > 0
          ? fetchPoliciesByColumn('order_id', orderIds)
          : Promise.resolve({ data: [], error: null }),
        loadProductAssuranceMetadata(supabase, typedOrders),
      ]);

    const policiesError = byCustomerResult.error || byOrderResult.error;

    if (policiesError) {
      return NextResponse.json(
        { error: 'Failed to load assurance policies' },
        { status: 500 }
      );
    }

    const dedupedPoliciesById = new Map<string, InsurancePolicyDbRow>();
    for (const row of [
      ...((byCustomerResult.data ?? []) as unknown as InsurancePolicyDbRow[]),
      ...((byOrderResult.data ?? []) as unknown as InsurancePolicyDbRow[]),
    ]) {
      if (row.id && !dedupedPoliciesById.has(row.id)) {
        dedupedPoliciesById.set(row.id, row);
      }
    }
    const typedPolicies = Array.from(dedupedPoliciesById.values()).sort(
      (a, b) => {
        const aTime = a.created_at ? Date.parse(a.created_at) : 0;
        const bTime = b.created_at ? Date.parse(b.created_at) : 0;
        return (
          (Number.isNaN(bTime) ? 0 : bTime) - (Number.isNaN(aTime) ? 0 : aTime)
        );
      }
    );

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
      const orderDelivered = policy.order_id
        ? (orderMeta?.delivered ?? false)
        : true;
      const sdkClaimToken = mintSdkClaimTokenForPolicy(policy, {
        orderDelivered,
        fallbackEmail: user.email,
      });
      return mapPolicyToCustomerDto(policy, {
        orderDelivered,
        orderNumber: orderMeta?.orderNumber ?? null,
        sdkClaimToken,
      });
    });

    const activatableItems = buildActivatableAssuranceItems(
      typedOrders,
      typedPolicies,
      productMetaById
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

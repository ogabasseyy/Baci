import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import type { DashboardOrderPolicySummary } from './order-assurance-card';

/**
 * Fetches assurance policy summaries for a dashboard order server-side.
 * Fails open with an empty list so transient policy query or request-scope
 * errors do not block rendering the order details page.
 */
export async function getInitialOrderPolicies(
  orderId: string,
  merchantId: string
): Promise<DashboardOrderPolicySummary[]> {
  try {
    const supabase = createClient(await cookies());
    const { data, error } = await supabase
      .from('order_insurance_policies')
      .select(
        'id, mycover_policy_number, status, source, provider_name, coverage_amount, premium_amount, inspection_status, claim_status'
      )
      .eq('order_id', orderId)
      .eq('merchant_id', merchantId)
      .order('created_at', { ascending: false });

    if (error || !Array.isArray(data)) {
      return [];
    }

    return data as DashboardOrderPolicySummary[];
  } catch {
    return [];
  }
}

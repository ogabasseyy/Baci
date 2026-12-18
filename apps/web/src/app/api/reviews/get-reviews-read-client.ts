import { cookies } from 'next/headers';
import { createPublicClient } from '@/lib/supabase/public';
import { createClient } from '@/lib/supabase/server';

/**
 * Selects the Supabase client for GET /api/reviews.
 *
 * Dashboard requests (merchantId present) use the cookie-backed server client
 * so auth and merchant permission checks run. Public storefront reads use the
 * stateless public client to avoid triggering stale refresh-token errors.
 */
export async function getReviewsReadClient(isDashboardRequest: boolean) {
  if (isDashboardRequest) {
    return createClient(await cookies());
  }

  return createPublicClient({ clientInfo: 'baci-web-public-reviews' });
}

import { createAdminClient } from '@/lib/supabase/admin';
import { syncClaimsWithClient } from './insurance-claim-sync-runner';

/**
 * Sync status of pending claims from the MyCover v2 API into
 * `order_insurance_policies` (used by manual/admin reconciliation callers).
 */
export function syncClaimsStatus() {
  return syncClaimsWithClient(createAdminClient());
}

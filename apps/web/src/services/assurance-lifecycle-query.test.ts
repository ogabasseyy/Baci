// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { getMerchantAssuranceLifecycleSnapshot } from './assurance-lifecycle-query';
import { makeSnapshotSupabase } from './assurance-lifecycle-query.test-helpers';

describe('getMerchantAssuranceLifecycleSnapshot', () => {
  it('classifies pending inspection, expiring soon, unactivated stale items, and reminder chips', async () => {
    const { supabase, now } = makeSnapshotSupabase();
    const snapshot = await getMerchantAssuranceLifecycleSnapshot(
      supabase,
      'merch-1',
      now
    );

    expect(snapshot.kpis).toEqual({
      needsActivation: 1,
      pendingInspection: 1,
      activeClaims: 0,
      expiringSoon: 1,
      activePolicies: 2,
      inTransit: 0,
      needsAttention: 1,
    });

    const unactivated = snapshot.rows.find((r) => r.orderItemId === 'item-2');
    expect(unactivated?.stage).toBe('needs_activation');
    expect(unactivated?.customerId).toBe('cust-sade');
    expect(unactivated?.edgeFlags).toContain('stale_unactivated_14d');
    expect(unactivated?.reminders).toHaveLength(1);
  });
});

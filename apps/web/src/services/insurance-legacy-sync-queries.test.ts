// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  fetchAllMerchantCustomers,
  fetchAllMerchantPoliciesWithMyCoverId,
  fetchPendingMerchantPoliciesForSync,
  indexCustomersByUniqueEmail,
  indexPendingPoliciesForSync,
  takeMatchingPendingPolicy,
} from './insurance-legacy-sync-queries';

function makePaginatedSupabase(
  pages: { data: unknown[] | null; error: { message: string } | null }[]
) {
  const ranges: [number, number][] = [];
  const inCalls: [string, unknown[]][] = [];
  let pageIndex = 0;

  const builder = {
    select: () => builder,
    eq: () => builder,
    not: () => builder,
    is: () => builder,
    in: (col: string, values: unknown[]) => {
      inCalls.push([col, values]);
      return builder;
    },
    order: () => builder,
    range: (from: number, to: number) => {
      ranges.push([from, to]);
      const result = pages[pageIndex] ?? { data: [], error: null };
      pageIndex += 1;
      return Promise.resolve(result);
    },
  };

  return {
    ranges,
    inCalls,
    supabase: {
      from: vi.fn(() => builder),
    } as unknown as SupabaseClient,
  };
}

describe('insurance-legacy-sync-queries', () => {
  describe('fetchAllMerchantPoliciesWithMyCoverId', () => {
    it('paginates deterministically until a partial page ends the scan', async () => {
      const { supabase, ranges } = makePaginatedSupabase([
        {
          data: [
            { id: '1', mycover_policy_id: 'mc-1', customer_id: null },
            { id: '2', mycover_policy_id: 'mc-2', customer_id: 'c-1' },
          ],
          error: null,
        },
        {
          data: [{ id: '3', mycover_policy_id: 'mc-3', customer_id: null }],
          error: null,
        },
      ]);

      const result = await fetchAllMerchantPoliciesWithMyCoverId(
        supabase,
        'merch-1',
        2,
        5
      );

      expect(ranges).toEqual([
        [0, 1],
        [2, 3],
      ]);
      expect(result.truncated).toBe(false);
      expect(result.rows).toHaveLength(3);
    });

    it('flags truncated=true when maxPages are exhausted with full pages', async () => {
      const { supabase } = makePaginatedSupabase([
        { data: [{ id: '1' }, { id: '2' }], error: null },
        { data: [{ id: '3' }, { id: '4' }], error: null },
      ]);

      const result = await fetchAllMerchantPoliciesWithMyCoverId(
        supabase,
        'merch-1',
        2,
        2
      );

      expect(result.truncated).toBe(true);
      expect(result.rows).toHaveLength(4);
    });

    it('throws when the database query fails', async () => {
      const { supabase } = makePaginatedSupabase([
        { data: null, error: { message: 'timeout' } },
      ]);

      await expect(
        fetchAllMerchantPoliciesWithMyCoverId(supabase, 'merch-1', 2, 2)
      ).rejects.toThrow('Failed to read existing policies: timeout');
    });
  });

  describe('fetchAllMerchantCustomers', () => {
    it('paginates merchant customers and propagates errors', async () => {
      const { supabase } = makePaginatedSupabase([
        {
          data: [
            {
              id: 'c-1',
              email: 'ada@example.com',
              first_name: 'Ada',
              last_name: 'L',
              phone: null,
            },
          ],
          error: null,
        },
      ]);

      const ok = await fetchAllMerchantCustomers(supabase, 'merch-1', 10, 2);
      expect(ok.truncated).toBe(false);
      expect(ok.rows).toHaveLength(1);

      const errClient = makePaginatedSupabase([
        { data: null, error: { message: 'permission denied' } },
      ]);
      await expect(
        fetchAllMerchantCustomers(errClient.supabase, 'merch-1', 10, 2)
      ).rejects.toThrow('Failed to read merchant customers: permission denied');
    });
  });

  describe('indexCustomersByUniqueEmail', () => {
    it('normalizes emails and excludes duplicates belonging to distinct IDs', () => {
      const { customerByEmail, ambiguousEmails } = indexCustomersByUniqueEmail([
        {
          id: 'c-1',
          email: ' Unique@Example.com ',
          first_name: 'Ada',
          last_name: 'Lovelace',
          phone: '0801',
        },
        {
          id: 'c-2',
          email: 'dup@example.com',
          first_name: 'First',
          last_name: null,
          phone: null,
        },
        {
          id: 'c-3',
          email: 'DUP@example.com',
          first_name: 'Second',
          last_name: null,
          phone: null,
        },
        {
          id: 'c-4',
          email: null,
          first_name: 'NoEmail',
          last_name: null,
          phone: null,
        },
      ]);

      expect(customerByEmail.get('unique@example.com')).toEqual({
        id: 'c-1',
        email: 'unique@example.com',
        name: 'Ada Lovelace',
        phone: '0801',
      });
      expect(customerByEmail.has('dup@example.com')).toBe(false);
      expect(ambiguousEmails.has('dup@example.com')).toBe(true);
    });
  });

  describe('fetchPendingMerchantPoliciesForSync & index helpers', () => {
    it('fetches processing and metadata-incomplete active rows without mycover_policy_id and matches/removes them cleanly', async () => {
      const { supabase, inCalls } = makePaginatedSupabase([
        {
          data: [
            {
              id: 'pending-1',
              mycover_reference_id: 'baci-act-1',
              mycover_request_id: 'req-1',
              mycover_purchase_id: null,
              status: 'processing',
              policy_expiry_date: null,
            },
            {
              id: 'active-incomplete-1',
              mycover_reference_id: 'baci-act-2',
              mycover_request_id: 'req-2',
              mycover_purchase_id: 'purch-2',
              status: 'active',
              policy_expiry_date: null,
            },
          ],
          error: null,
        },
      ]);

      const pending = await fetchPendingMerchantPoliciesForSync(
        supabase,
        'merch-1',
        10,
        2
      );
      expect(inCalls).toEqual([['status', ['processing', 'active']]]);
      expect(pending.truncated).toBe(false);
      expect(pending.rows).toHaveLength(2);

      const indexes = indexPendingPoliciesForSync(pending.rows);
      expect(
        takeMatchingPendingPolicy(indexes, { referenceId: 'baci-act-1' })?.id
      ).toBe('pending-1');
      expect(
        takeMatchingPendingPolicy(indexes, { requestId: 'req-1' })
      ).toBeNull();
      expect(
        takeMatchingPendingPolicy(indexes, { purchaseId: 'purch-2' })?.id
      ).toBe('active-incomplete-1');
    });
  });
});

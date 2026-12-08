import type { SupabaseClient } from '@supabase/supabase-js';
import type { MatchedCustomerInfo } from './insurance-legacy-mapper';

export const LEGACY_SYNC_DB_PAGE_SIZE = 1000;
export const MAX_LEGACY_SYNC_DB_PAGES = 10;

export interface PaginatedDbQueryResult<T> {
  rows: T[];
  truncated: boolean;
}

export interface LegacyExistingPolicyRow {
  id: string;
  mycover_policy_id: string;
  customer_id: string | null;
  status?: string | null;
  policy_expiry_date?: string | null;
}

export interface LegacySyncCustomerDbRow {
  id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
}

/**
 * Fetches all merchant insurance policies with a non-null `mycover_policy_id`
 * using deterministic ID ordering and range pagination to avoid PostgREST row caps.
 */
export async function fetchAllMerchantPoliciesWithMyCoverId(
  supabase: SupabaseClient,
  merchantId: string,
  pageSize = LEGACY_SYNC_DB_PAGE_SIZE,
  maxPages = MAX_LEGACY_SYNC_DB_PAGES
): Promise<PaginatedDbQueryResult<LegacyExistingPolicyRow>> {
  const rows: LegacyExistingPolicyRow[] = [];
  for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
    const offset = pageIndex * pageSize;
    const { data, error } = await supabase
      .from('order_insurance_policies')
      .select('id, mycover_policy_id, customer_id, status, policy_expiry_date')
      .eq('merchant_id', merchantId)
      .not('mycover_policy_id', 'is', null)
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) {
      throw new Error(`Failed to read existing policies: ${error.message}`);
    }

    const page = (data ?? []) as LegacyExistingPolicyRow[];
    rows.push(...page);
    if (page.length < pageSize) {
      return { rows, truncated: false };
    }
  }
  return { rows, truncated: true };
}

/**
 * Fetches all merchant customer records using deterministic ID ordering and
 * range pagination so email matching never silently truncates at PostgREST's cap.
 */
export async function fetchAllMerchantCustomers(
  supabase: SupabaseClient,
  merchantId: string,
  pageSize = LEGACY_SYNC_DB_PAGE_SIZE,
  maxPages = MAX_LEGACY_SYNC_DB_PAGES
): Promise<PaginatedDbQueryResult<LegacySyncCustomerDbRow>> {
  const rows: LegacySyncCustomerDbRow[] = [];
  for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
    const offset = pageIndex * pageSize;
    const { data, error } = await supabase
      .from('customers')
      .select('id, email, first_name, last_name, phone')
      .eq('merchant_id', merchantId)
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) {
      throw new Error(`Failed to read merchant customers: ${error.message}`);
    }

    const page = (data ?? []) as LegacySyncCustomerDbRow[];
    rows.push(...page);
    if (page.length < pageSize) {
      return { rows, truncated: false };
    }
  }
  return { rows, truncated: true };
}

/**
 * Indexes merchant customers by normalized lowercase email while excluding any
 * email shared by distinct customer IDs so legacy policies never link arbitrarily.
 */
export function indexCustomersByUniqueEmail(
  customerRows: LegacySyncCustomerDbRow[]
): {
  customerByEmail: Map<string, MatchedCustomerInfo>;
  ambiguousEmails: Set<string>;
} {
  const customerByEmail = new Map<string, MatchedCustomerInfo>();
  const ambiguousEmails = new Set<string>();

  for (const c of customerRows) {
    const norm = c.email?.trim().toLowerCase();
    if (!norm || ambiguousEmails.has(norm)) {
      continue;
    }

    const existing = customerByEmail.get(norm);
    if (existing && existing.id !== c.id) {
      customerByEmail.delete(norm);
      ambiguousEmails.add(norm);
      continue;
    }

    customerByEmail.set(norm, {
      id: c.id,
      email: norm,
      name: [c.first_name, c.last_name].filter(Boolean).join(' ') || null,
      phone: c.phone ?? null,
    });
  }

  return { customerByEmail, ambiguousEmails };
}

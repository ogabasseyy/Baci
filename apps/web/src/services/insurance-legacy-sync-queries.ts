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
  inspection_status?: string | null;
}

export interface LegacyPendingPolicyRow {
  id: string;
  mycover_reference_id: string | null;
  mycover_provider_reference_id?: string | null;
  mycover_request_id: string | null;
  mycover_purchase_id: string | null;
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
      .select(
        'id, mycover_policy_id, customer_id, status, policy_expiry_date, inspection_status'
      )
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
 * Fetches processing and metadata-incomplete active merchant insurance policies
 * that do not yet carry a `mycover_policy_id`, so legacy sync can reconcile
 * them in place rather than importing duplicate orderless rows.
 */
export async function fetchPendingMerchantPoliciesForSync(
  supabase: SupabaseClient,
  merchantId: string,
  pageSize = LEGACY_SYNC_DB_PAGE_SIZE,
  maxPages = MAX_LEGACY_SYNC_DB_PAGES
): Promise<PaginatedDbQueryResult<LegacyPendingPolicyRow>> {
  const rows: LegacyPendingPolicyRow[] = [];
  for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
    const offset = pageIndex * pageSize;
    const { data, error } = await supabase
      .from('order_insurance_policies')
      .select(
        'id, mycover_reference_id, mycover_provider_reference_id, mycover_request_id, mycover_purchase_id, status, policy_expiry_date'
      )
      .eq('merchant_id', merchantId)
      .is('mycover_policy_id', null)
      .in('status', ['processing', 'active'])
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) {
      throw new Error(`Failed to read pending policies: ${error.message}`);
    }

    const page = (data ?? []) as LegacyPendingPolicyRow[];
    rows.push(...page);
    if (page.length < pageSize) {
      return { rows, truncated: false };
    }
  }
  return { rows, truncated: true };
}

/**
 * Indexes pending processing rows by provider purchase, reference, and request
 * IDs for reconciliation during legacy sync.
 */
export function indexPendingPoliciesForSync(rows: LegacyPendingPolicyRow[]): {
  byPurchaseId: Map<string, LegacyPendingPolicyRow>;
  byReferenceId: Map<string, LegacyPendingPolicyRow>;
  byRequestId: Map<string, LegacyPendingPolicyRow>;
} {
  const byPurchaseId = new Map<string, LegacyPendingPolicyRow>();
  const byReferenceId = new Map<string, LegacyPendingPolicyRow>();
  const byRequestId = new Map<string, LegacyPendingPolicyRow>();

  for (const row of rows) {
    if (row.mycover_purchase_id) {
      byPurchaseId.set(row.mycover_purchase_id, row);
    }
    if (row.mycover_reference_id) {
      byReferenceId.set(row.mycover_reference_id, row);
    }
    if (row.mycover_provider_reference_id) {
      byReferenceId.set(row.mycover_provider_reference_id, row);
    }
    if (row.mycover_request_id) {
      byRequestId.set(row.mycover_request_id, row);
    }
  }

  return { byPurchaseId, byReferenceId, byRequestId };
}

/**
 * Finds and removes a matching local `processing` row for a MyCover policy
 * discovered during sync so the pending row is reconciled instead of duplicated.
 */
export function takeMatchingPendingPolicy(
  indexes: ReturnType<typeof indexPendingPoliciesForSync>,
  identifiers: {
    purchaseId?: string | null;
    referenceId?: string | null;
    requestId?: string | null;
  }
): LegacyPendingPolicyRow | null {
  const purchaseId = identifiers.purchaseId?.trim();
  const referenceId = identifiers.referenceId?.trim();
  const requestId = identifiers.requestId?.trim();
  const match =
    (purchaseId ? indexes.byPurchaseId.get(purchaseId) : undefined) ??
    (referenceId ? indexes.byReferenceId.get(referenceId) : undefined) ??
    (requestId ? indexes.byRequestId.get(requestId) : undefined) ??
    null;
  if (!match) return null;

  if (match.mycover_purchase_id) {
    indexes.byPurchaseId.delete(match.mycover_purchase_id);
  }
  if (match.mycover_reference_id) {
    indexes.byReferenceId.delete(match.mycover_reference_id);
  }
  if (match.mycover_provider_reference_id) {
    indexes.byReferenceId.delete(match.mycover_provider_reference_id);
  }
  if (match.mycover_request_id) {
    indexes.byRequestId.delete(match.mycover_request_id);
  }
  return match;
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

export interface IndexedExistingPolicy {
  id: string;
  status: string | null;
  policy_expiry_date: string | null;
  inspection_status: string | null;
}

/** Indexes existing synced policies by `mycover_policy_id`. */
export function indexExistingPoliciesForSync(
  rows: LegacyExistingPolicyRow[]
): Map<string, IndexedExistingPolicy> {
  const byMyCoverId = new Map<string, IndexedExistingPolicy>();
  for (const row of rows) {
    if (row.mycover_policy_id) {
      byMyCoverId.set(row.mycover_policy_id, {
        id: row.id,
        status: row.status ?? null,
        policy_expiry_date: row.policy_expiry_date ?? null,
        inspection_status: row.inspection_status ?? null,
      });
    }
  }
  return byMyCoverId;
}

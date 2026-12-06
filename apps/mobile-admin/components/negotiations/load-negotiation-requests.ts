import { normalizeNegotiationCustomerEmail } from '@baci/shared';
import { supabase } from '@/lib/supabase';
import type { NegotiationCardRequest } from './NegotiationCard';

// Bound encoded URLs even when guest email addresses are long.
const CUSTOMER_LOOKUP_BATCH_SIZE = 20;

async function loadCustomerBatches<T>(
  keys: string[],
  lookup: (batch: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>
) {
  const batches: Promise<T[]>[] = [];
  for (let i = 0; i < keys.length; i += CUSTOMER_LOOKUP_BATCH_SIZE) {
    const batch = keys.slice(i, i + CUSTOMER_LOOKUP_BATCH_SIZE);
    batches.push(
      Promise.resolve()
        .then(() => lookup(batch))
        .then(({ data, error }) => {
          if (error) throw error;
          return data ?? [];
        })
    );
  }
  const results = await Promise.allSettled(batches);
  if (results.some((result) => result.status === 'rejected')) {
    console.warn('Some negotiation customer names could not be loaded.');
  }
  return results.flatMap((result) =>
    result.status === 'fulfilled' ? result.value : []
  );
}

function guestEmailFilter(emails: string[]): string {
  return emails
    .map((email) => {
      // Match the whole email literally, then quote it for PostgREST OR syntax.
      const escapedEmail = email.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&');
      const pattern = `^${escapedEmail}$`.replace(/[\\"]/g, '\\$&');
      return `email.imatch."${pattern}"`;
    })
    .join(',');
}

// Module-scope helpers keep try/throw out of the component body so React
// Compiler can memoize the screen (try/finally + throw-in-try are bailouts).
export async function loadNegotiationRequests(
  merchantId: string
): Promise<NegotiationCardRequest[]> {
  // NOTE: `negotiation_requests` has no top-level `current_price` column —
  // selecting it returns a 400 ("column does not exist") and breaks the whole
  // screen. The pre-offer price lives in `item_info.current_price` (single-item
  // offers only); whole-cart "total" offers carry no per-item price. Derive the
  // display price from item_info so the query stays valid.
  const { data, error } = await supabase
    .from('negotiation_requests')
    .select(
      'id, customer_id, type, status, offered_price, item_info, cart_snapshot, customer_email, customer_phone, counter_offer, created_at, evidence_url'
    )
    .eq('merchant_id', merchantId)
    .order('created_at', { ascending: false });

  if (error) throw error;

  const userIds = [
    ...new Set((data ?? []).map((row) => row.customer_id).filter(Boolean)),
  ];
  const guestEmails = [
    ...new Set(
      (data ?? [])
        .filter((row) => !row.customer_id)
        .map((row) => normalizeNegotiationCustomerEmail(row.customer_email))
        .filter((email) => email !== null)
    ),
  ];
  const [profiles, guests] = await Promise.all([
    loadCustomerBatches(userIds, (batch) =>
      supabase
        .from('customers')
        .select('user_id, full_name, first_name, last_name')
        .eq('merchant_id', merchantId)
        .in('user_id', batch)
    ),
    loadCustomerBatches(guestEmails, (batch) =>
      supabase
        .from('customers')
        .select('email, full_name, first_name, last_name')
        .eq('merchant_id', merchantId)
        .or(guestEmailFilter(batch))
    ),
  ]);
  const guestNames = new Map(
    guests.map((profile) => [
      normalizeNegotiationCustomerEmail(profile.email),
      profile.full_name?.trim() ||
        [profile.first_name, profile.last_name]
          .filter(Boolean)
          .join(' ')
          .trim(),
    ])
  );
  const names = new Map(
    profiles.map((profile) => [
      profile.user_id,
      profile.full_name?.trim() ||
        [profile.first_name, profile.last_name]
          .filter(Boolean)
          .join(' ')
          .trim(),
    ])
  );
  return (data ?? []).map((row) => ({
    ...row,
    customer_name:
      (row.customer_id
        ? names.get(row.customer_id)
        : guestNames.get(
            normalizeNegotiationCustomerEmail(row.customer_email)
          )) || null,
    // cart_snapshot is arbitrary client-supplied JSONB; coerce anything that
    // isn't an array to null so one malformed row can't crash the list on .map.
    cart_snapshot: Array.isArray(row.cart_snapshot) ? row.cart_snapshot : null,
    current_price: row.item_info?.current_price ?? null,
  })) as NegotiationCardRequest[];
}

import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

export type EmailCampaignSegment =
  | 'all_active'
  | 'recent_buyers_2026'
  | 'santa_wishers'
  | 'santa_granted_unpurchased'
  | 'santa_denied_bnpl';

export interface CampaignRecipient {
  email: string;
  name?: string;
}

const SAFE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PAGE_SIZE = 1000;

function addRecipient(
  map: Map<string, CampaignRecipient>,
  rawEmail: unknown,
  rawName?: unknown
) {
  if (typeof rawEmail !== 'string') return;
  const email = rawEmail.trim().toLowerCase();
  if (!email || !SAFE_EMAIL_REGEX.test(email) || map.has(email)) return;

  const name =
    typeof rawName === 'string' && rawName.trim() ? rawName.trim() : undefined;
  map.set(email, { email, ...(name ? { name } : {}) });
}

async function fetchAllPages<T>(
  label: string,
  fetchPage: (
    from: number,
    to: number
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const rows: T[] = [];
  let offset = 0;

  while (true) {
    const { data, error } = await fetchPage(offset, offset + PAGE_SIZE - 1);
    if (error) {
      throw new Error(`Failed to ${label}: ${error.message}`);
    }
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) {
      break;
    }
    offset += PAGE_SIZE;
  }

  return rows;
}

export async function resolveSegmentRecipients(
  supabase: SupabaseClient,
  merchantId: string,
  segment: EmailCampaignSegment
): Promise<CampaignRecipient[]> {
  const recipients = new Map<string, CampaignRecipient>();

  if (segment === 'all_active') {
    const rows = await fetchAllPages<{ email: string }>(
      'load subscribers',
      (from, to) =>
        supabase
          .from('newsletter_subscribers')
          .select('email')
          .eq('merchant_id', merchantId)
          .eq('status', 'subscribed')
          .order('email', { ascending: true })
          .range(from, to)
    );
    for (const row of rows) {
      addRecipient(recipients, row.email);
    }
  } else if (segment === 'recent_buyers_2026') {
    const rows = await fetchAllPages<{
      customer_email: string | null;
      customer_name: string | null;
    }>('load 2026 buyers', (from, to) =>
      supabase
        .from('orders')
        .select('customer_email, customer_name')
        .eq('merchant_id', merchantId)
        .eq('payment_status', 'paid')
        .gte('created_at', '2026-01-01T00:00:00Z')
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to)
    );
    for (const row of rows) {
      addRecipient(recipients, row.customer_email, row.customer_name);
    }
  } else {
    const rows = await fetchAllPages<{ customer_email: string | null }>(
      'load Santa recipients',
      (from, to) => {
        let query = supabase
          .from('santa_interactions')
          .select('customer_email')
          .eq('merchant_id', merchantId)
          .not('customer_email', 'is', null);

        if (segment === 'santa_granted_unpurchased') {
          query = query
            .eq('interaction_type', 'wish_granted')
            .is('order_id', null);
        } else if (segment === 'santa_denied_bnpl') {
          query = query.eq('interaction_type', 'wish_denied');
        }

        return query
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, to);
      }
    );

    const optedInRows = await fetchAllPages<{ email: string }>(
      'verify Santa recipient opt-in',
      (from, to) =>
        supabase
          .from('newsletter_subscribers')
          .select('email')
          .eq('merchant_id', merchantId)
          .eq('status', 'subscribed')
          .order('email', { ascending: true })
          .range(from, to)
    );

    const optedInSet = new Set<string>();
    for (const row of optedInRows) {
      if (typeof row.email === 'string') {
        const normalized = row.email.trim().toLowerCase();
        if (normalized) optedInSet.add(normalized);
      }
    }

    const paidBuyerEmails = new Set<string>();
    if (segment === 'santa_granted_unpurchased') {
      const paidOrders = await fetchAllPages<{ customer_email: string | null }>(
        'load paid buyer exclusions',
        (from, to) =>
          supabase
            .from('orders')
            .select('customer_email')
            .eq('merchant_id', merchantId)
            .eq('payment_status', 'paid')
            .not('customer_email', 'is', null)
            .order('id', { ascending: true })
            .range(from, to)
      );
      for (const order of paidOrders) {
        if (typeof order.customer_email === 'string') {
          const normalized = order.customer_email.trim().toLowerCase();
          if (normalized) paidBuyerEmails.add(normalized);
        }
      }
    }

    for (const row of rows) {
      const normalized =
        typeof row.customer_email === 'string'
          ? row.customer_email.trim().toLowerCase()
          : '';
      if (
        normalized &&
        optedInSet.has(normalized) &&
        !paidBuyerEmails.has(normalized)
      ) {
        addRecipient(recipients, normalized);
      }
    }
  }

  if (recipients.size === 0) {
    return [];
  }

  const [suppressedRows, unsubscribedRows] = await Promise.all([
    fetchAllPages<{ email: string }>('load email suppressions', (from, to) =>
      supabase
        .from('email_suppressions')
        .select('email')
        .or(`merchant_id.eq.${merchantId},merchant_id.is.null`)
        .order('id', { ascending: true })
        .range(from, to)
    ),
    fetchAllPages<{ email: string }>(
      'load unsubscribed newsletter addresses',
      (from, to) =>
        supabase
          .from('newsletter_subscribers')
          .select('email')
          .eq('merchant_id', merchantId)
          .eq('status', 'unsubscribed')
          .order('email', { ascending: true })
          .range(from, to)
    ),
  ]);

  const suppressedSet = new Set(
    [...suppressedRows, ...unsubscribedRows]
      .map((row) =>
        typeof row.email === 'string' ? row.email.trim().toLowerCase() : ''
      )
      .filter(Boolean)
  );

  return Array.from(recipients.values()).filter(
    (recipient) => !suppressedSet.has(recipient.email)
  );
}

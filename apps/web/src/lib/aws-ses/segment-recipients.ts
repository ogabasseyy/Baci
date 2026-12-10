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

export async function resolveSegmentRecipients(
  supabase: SupabaseClient,
  merchantId: string,
  segment: EmailCampaignSegment
): Promise<CampaignRecipient[]> {
  const recipients = new Map<string, CampaignRecipient>();

  if (segment === 'all_active') {
    const { data, error } = await supabase
      .from('newsletter_subscribers')
      .select('email')
      .eq('merchant_id', merchantId)
      .eq('status', 'subscribed')
      .limit(5000);
    if (error) {
      throw new Error(`Failed to load subscribers: ${error.message}`);
    }
    for (const row of data ?? []) {
      addRecipient(recipients, row.email);
    }
  } else if (segment === 'recent_buyers_2026') {
    const { data, error } = await supabase
      .from('orders')
      .select('customer_email, customer_name')
      .eq('merchant_id', merchantId)
      .eq('payment_status', 'paid')
      .gte('created_at', '2026-01-01T00:00:00Z')
      .order('created_at', { ascending: false })
      .limit(5000);
    if (error) {
      throw new Error(`Failed to load 2026 buyers: ${error.message}`);
    }
    for (const row of data ?? []) {
      addRecipient(recipients, row.customer_email, row.customer_name);
    }
  } else {
    let query = supabase
      .from('santa_interactions')
      .select('customer_email')
      .eq('merchant_id', merchantId)
      .not('customer_email', 'is', null);

    if (segment === 'santa_granted_unpurchased') {
      query = query.eq('interaction_type', 'wish_granted').is('order_id', null);
    } else if (segment === 'santa_denied_bnpl') {
      query = query.eq('interaction_type', 'wish_denied');
    }

    const { data, error } = await query
      .order('created_at', { ascending: false })
      .limit(5000);
    if (error) {
      throw new Error(`Failed to load Santa recipients: ${error.message}`);
    }

    const optedInSet = new Set<string>();
    const pageSize = 1000;
    let offset = 0;

    while (true) {
      const { data: optedInRows, error: optInError } = await supabase
        .from('newsletter_subscribers')
        .select('email')
        .eq('merchant_id', merchantId)
        .eq('status', 'subscribed')
        .range(offset, offset + pageSize - 1);
      if (optInError) {
        throw new Error(
          `Failed to verify Santa recipient opt-in: ${optInError.message}`
        );
      }

      const batch = optedInRows ?? [];
      for (const row of batch) {
        if (typeof row.email === 'string') {
          const normalized = row.email.trim().toLowerCase();
          if (normalized) {
            optedInSet.add(normalized);
          }
        }
      }

      if (batch.length < pageSize) {
        break;
      }
      offset += pageSize;
    }

    for (const row of data ?? []) {
      const normalized =
        typeof row.customer_email === 'string'
          ? row.customer_email.trim().toLowerCase()
          : '';
      if (normalized && optedInSet.has(normalized)) {
        addRecipient(recipients, normalized);
      }
    }
  }

  const allEmails = Array.from(recipients.keys());
  if (allEmails.length === 0) {
    return [];
  }

  const { data: suppressedRows, error: supError } = await supabase
    .from('email_suppressions')
    .select('email')
    .or(`merchant_id.eq.${merchantId},merchant_id.is.null`);

  if (supError) {
    throw new Error(`Failed to load email suppressions: ${supError.message}`);
  }

  const suppressedSet = new Set(
    (suppressedRows ?? [])
      .map((row) =>
        typeof row.email === 'string' ? row.email.trim().toLowerCase() : ''
      )
      .filter(Boolean)
  );

  return Array.from(recipients.values()).filter(
    (recipient) => !suppressedSet.has(recipient.email)
  );
}

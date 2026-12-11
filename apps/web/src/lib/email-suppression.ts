import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

export type EmailSuppressionReason =
  | 'hard_bounce'
  | 'spam_complaint'
  | 'unsubscribed'
  | 'manual';

export interface RecordEmailSuppressionInput {
  email: string;
  merchantId?: string | null;
  reason: EmailSuppressionReason;
  source?: string;
  supabase?: SupabaseClient | null;
}

const SAFE_SCOPE_ID_REGEX = /^[a-zA-Z0-9-]+$/;

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Checks whether an email address is suppressed for a merchant (or globally).
 * Fails open (`false`) if no suppression client is provided or if the store
 * is unavailable so transient DB issues do not block outbound mail.
 */
export async function isEmailSuppressed(
  email: string,
  merchantId?: string | null,
  supabase?: SupabaseClient | null
): Promise<boolean> {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail || !supabase) {
    return false;
  }

  try {
    let query = supabase
      .from('email_suppressions')
      .select('id')
      .eq('email', normalizedEmail);

    if (merchantId && SAFE_SCOPE_ID_REGEX.test(merchantId)) {
      query = query.or(`merchant_id.eq.${merchantId},merchant_id.is.null`);
    } else {
      query = query.is('merchant_id', null);
    }

    const { data, error } = await query.limit(1);
    if (error) {
      console.error('Failed to check email suppression:', error.message);
      return false;
    }

    return Array.isArray(data) && data.length > 0;
  } catch (error) {
    console.error('Unexpected error checking email suppression:', error);
    return false;
  }
}

/**
 * Records or updates an email suppression entry for a merchant or globally.
 */
export async function recordEmailSuppression({
  email,
  merchantId = null,
  reason,
  source = 'system',
  supabase = null,
}: RecordEmailSuppressionInput): Promise<{ recorded: boolean }> {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail || !supabase) {
    return { recorded: false };
  }

  const scopedMerchantId =
    merchantId && SAFE_SCOPE_ID_REGEX.test(merchantId) ? merchantId : null;

  try {
    let existingQuery = supabase
      .from('email_suppressions')
      .select('id, reason')
      .eq('email', normalizedEmail);

    existingQuery = scopedMerchantId
      ? existingQuery.eq('merchant_id', scopedMerchantId)
      : existingQuery.is('merchant_id', null);

    const { data: existing, error: lookupError } =
      await existingQuery.maybeSingle();

    if (lookupError) {
      console.error(
        'Failed to look up existing email suppression:',
        lookupError.message
      );
      return { recorded: false };
    }

    const now = new Date().toISOString();
    if (existing?.id) {
      const existingReason =
        typeof existing.reason === 'string' ? existing.reason : null;
      const preservesPermanentReason =
        reason === 'unsubscribed' &&
        existingReason !== null &&
        existingReason !== 'unsubscribed';
      if (preservesPermanentReason) {
        return { recorded: true };
      }

      let update = supabase
        .from('email_suppressions')
        .update({ reason, source, updated_at: now })
        .eq('id', existing.id);
      if (reason === 'unsubscribed') {
        update = update.eq('reason', 'unsubscribed');
      }
      const { error: updateError } = await update;

      if (updateError) {
        console.error(
          'Failed to update email suppression:',
          updateError.message
        );
        return { recorded: false };
      }
      return { recorded: true };
    }

    const { error: insertError } = await supabase
      .from('email_suppressions')
      .insert({
        email: normalizedEmail,
        merchant_id: scopedMerchantId,
        reason,
        source,
        updated_at: now,
      });

    if (insertError) {
      if (insertError.code === '23505') {
        let retryUpdate = supabase
          .from('email_suppressions')
          .update({ reason, source, updated_at: now })
          .eq('email', normalizedEmail);
        retryUpdate = scopedMerchantId
          ? retryUpdate.eq('merchant_id', scopedMerchantId)
          : retryUpdate.is('merchant_id', null);
        if (reason === 'unsubscribed') {
          retryUpdate = retryUpdate.eq('reason', 'unsubscribed');
        }
        const { error: retryError } = await retryUpdate;
        if (!retryError) {
          return { recorded: true };
        }
      }
      console.error('Failed to insert email suppression:', insertError.message);
      return { recorded: false };
    }

    return { recorded: true };
  } catch (error) {
    console.error('Unexpected error recording email suppression:', error);
    return { recorded: false };
  }
}

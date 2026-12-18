import type { SupabaseClient } from '@supabase/supabase-js';
import { notifyCustomer } from '@/lib/expo-push';
import { logger } from '@/lib/logger';
import {
  PAID_ORDER_EMAIL_FALLBACK_ROOT_DOMAIN,
  resolveMerchantUrl,
} from '@/lib/payments/paid-order-email-utils';
import { sendEmail } from '@/lib/zeptomail';
import {
  type AssuranceLifecycleChannel,
  type AssuranceLifecycleEventType,
  claimAssuranceLifecycleEvent,
  finalizeAssuranceLifecycleEvent,
} from './assurance-lifecycle-events';

export interface MerchantAssuranceContext {
  merchantId: string;
  merchantName: string;
  assuranceUrl: string;
  supportEmail?: string;
}

export interface LifecycleDispatchResult {
  sent: boolean;
  duplicate: boolean;
  channel: AssuranceLifecycleChannel;
  eventType: AssuranceLifecycleEventType;
}

/** Resolves merchant name, storefront `/account/assurance` URL, and support email. */
export async function resolveMerchantAssuranceContext(
  supabase: SupabaseClient,
  merchantId: string
): Promise<MerchantAssuranceContext | null> {
  const { data: merchant, error } = await supabase
    .from('merchants')
    .select('business_name, slug, email, support_email')
    .eq('id', merchantId)
    .maybeSingle();

  if (error || !merchant) return null;

  const rootDomain =
    process.env.NEXT_PUBLIC_ROOT_DOMAIN ||
    PAID_ORDER_EMAIL_FALLBACK_ROOT_DOMAIN;
  const storeUrl = resolveMerchantUrl({
    merchantDetails: {
      business_name: merchant.business_name,
      cac_rc_number: null,
      email: merchant.email,
      email_sender_name: null,
      slug: merchant.slug,
      support_email: merchant.support_email,
      tax_identification_number: null,
    },
    rootDomain,
  });

  return {
    merchantId,
    merchantName: merchant.business_name || 'Ogabassey',
    assuranceUrl: `${storeUrl.replace(/\/$/, '')}/account/assurance`,
    supportEmail: merchant.support_email || merchant.email || undefined,
  };
}

async function resolveCustomerUserId(
  supabase: SupabaseClient,
  customerId: string | null | undefined
): Promise<string | null> {
  if (!customerId) return null;
  const { data } = await supabase
    .from('customers')
    .select('user_id')
    .eq('id', customerId)
    .maybeSingle();
  return data?.user_id ?? null;
}

/** Atomically claims a lifecycle event, sends email/push, and records outcome. */
export async function deliverLifecycleNotification(params: {
  supabase: SupabaseClient;
  context: MerchantAssuranceContext;
  policyId?: string | null;
  orderId?: string | null;
  orderItemId?: string | null;
  eventType: AssuranceLifecycleEventType;
  dedupeKey: string;
  customerId?: string | null;
  recipientEmail?: string | null;
  recipientName: string;
  subject: string;
  htmlContent: string;
  textContent: string;
  pushTitle: string;
  pushBody: string;
  pushData: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}): Promise<LifecycleDispatchResult> {
  const trimmedEmail = params.recipientEmail?.trim() || null;
  const userId = await resolveCustomerUserId(
    params.supabase,
    params.customerId
  );
  if (!trimmedEmail && !userId) {
    return {
      sent: false,
      duplicate: false,
      channel: 'system',
      eventType: params.eventType,
    };
  }

  const plannedChannel: AssuranceLifecycleChannel =
    trimmedEmail && userId ? 'email_and_push' : trimmedEmail ? 'email' : 'push';
  const claim = await claimAssuranceLifecycleEvent(params.supabase, {
    merchantId: params.context.merchantId,
    policyId: params.policyId,
    orderId: params.orderId,
    orderItemId: params.orderItemId,
    eventType: params.eventType,
    dedupeKey: params.dedupeKey,
    channel: plannedChannel,
    recipientEmail: trimmedEmail,
    metadata: params.metadata,
  });

  if (!claim.claimed) {
    return {
      sent: false,
      duplicate: claim.duplicate,
      channel: plannedChannel,
      eventType: params.eventType,
    };
  }

  let emailed = false;
  if (trimmedEmail) {
    try {
      const emailRes = await sendEmail({
        to: trimmedEmail,
        toName: params.recipientName,
        subject: params.subject,
        htmlContent: params.htmlContent,
        textContent: params.textContent,
        emailType: 'noreply',
        fromName: params.context.merchantName,
        merchantId: params.context.merchantId,
      });
      emailed = emailRes.success;
    } catch (err) {
      logger.warn({
        message: 'Assurance lifecycle email failed',
        error: err,
        eventType: params.eventType,
      });
    }
  }

  let pushed = false;
  if (userId) {
    try {
      const pushRes = await notifyCustomer(
        userId,
        params.pushTitle,
        params.pushBody,
        { ...params.pushData, screen: 'assurance' },
        'orders',
        { merchantId: params.context.merchantId }
      );
      pushed = pushRes.sent > 0;
    } catch (err) {
      logger.warn({
        message: 'Assurance lifecycle push failed',
        error: err,
        eventType: params.eventType,
      });
    }
  }

  const delivered = emailed || pushed;
  const actualChannel: AssuranceLifecycleChannel =
    emailed && pushed
      ? 'email_and_push'
      : emailed
        ? 'email'
        : pushed
          ? 'push'
          : plannedChannel;

  await finalizeAssuranceLifecycleEvent(
    params.supabase,
    claim.id,
    delivered ? 'sent' : 'failed',
    { channel: actualChannel }
  );

  return {
    sent: delivered,
    duplicate: false,
    channel: actualChannel,
    eventType: params.eventType,
  };
}

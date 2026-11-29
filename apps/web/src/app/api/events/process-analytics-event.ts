import type { SupabaseClient } from '@supabase/supabase-js';
import { after, type NextRequest } from 'next/server';
import {
  isConversionEvent,
  normalizeEventType,
} from '@/lib/analytics/send-to-ad-platforms';
import { trustedServerAdPlatformFanout } from '@/lib/analytics/trusted-server-ad-platform-fanout';
import { buildAnalyticsEventData } from '@/lib/events/build-analytics-event-data';
import { clientMarketingTargets } from '@/lib/events/client-marketing-targets';
import { createEventIngressClient } from '@/lib/events/event-ingress-capability';
import { resolveEventIngressContext } from '@/lib/events/event-ingress-context';
import {
  isEventPipelineEnqueueEnabled,
  isLegacyAnalyticsFanoutDisabled,
  isUnverifiedEventTelemetryEnabled,
} from '@/lib/events/event-pipeline-config';
import { toClientAnalyticsDomainEventName } from '@/lib/events/event-route-registry';
import { isBotUserAgent } from '@/lib/events/is-bot-user-agent';
import { minimizeDeliveryData } from '@/lib/events/minimize-delivery-data';
import { recordAnalyticsDomainEvent } from '@/lib/events/record-analytics-domain-event';
import { shopperIp } from '@/lib/events/shopper-ip';
import { logger } from '@/lib/logger';
import { createClient as createServerClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import type { AnalyticsEventRequest } from '@/schemas/analytics-event';
import { buildLegacyAdPlatformFanoutEvent } from './build-legacy-ad-platform-fanout-event';
import { resolveLegacyFanoutContext } from './resolve-legacy-fanout-context';

export type ProcessEventResult =
  | { ok: true; eventId?: string }
  | { ok: false; status: number; body: { error: string; code?: string } };

type ResolvedContext = Awaited<ReturnType<typeof resolveEventIngressContext>>;

export interface EventBatchContext {
  contextSupabase?: SupabaseClient;
  ingressContexts: Map<string, ResolvedContext>;
  legacyFanoutMerchants: Map<string, string | null>;
}

export function createEventBatchContext(): EventBatchContext {
  return {
    ingressContexts: new Map(),
    legacyFanoutMerchants: new Map(),
  };
}

function deliveryData(input: AnalyticsEventRequest, request: NextRequest) {
  return {
    analytics_consent: input.analytics_consent === true,
    marketing_consent: input.marketing_consent === true,
    email: input.user_data?.em,
    external_id: input.user_data?.external_id,
    fbc: input.user_data?.fbc ?? request.cookies.get('_fbc')?.value,
    fbp: input.user_data?.fbp ?? request.cookies.get('_fbp')?.value,
    ip: shopperIp(request),
    phone: input.user_data?.ph,
    sccid: input.user_data?.sccid ?? request.cookies.get('ScCid')?.value,
    ttclid: input.user_data?.ttclid,
    ttp: input.user_data?.ttp ?? request.cookies.get('_ttp')?.value,
    ua: request.headers.get('user-agent') ?? undefined,
  };
}

function storeLegacyEvent(
  supabase: SupabaseClient,
  input: AnalyticsEventRequest,
  eventType: string,
  eventData: Record<string, unknown>,
  eventTimestamp: string
) {
  const row = {
    event_data: eventData,
    event_timestamp: eventTimestamp,
    merchant_id: input.merchant_id,
    source: input.source ?? 'web',
    event_type: eventType,
  };
  if (input.event_id) {
    return supabase.from('analytics_events').upsert(
      { ...row, event_id: input.event_id },
      {
        ignoreDuplicates: true,
        onConflict: 'merchant_id,event_id,event_type',
      }
    );
  }
  return supabase.from('analytics_events').insert(row);
}

async function getContextSupabase(batchContext?: EventBatchContext) {
  if (batchContext?.contextSupabase) {
    return batchContext.contextSupabase;
  }
  const client = await createServerClient();
  if (batchContext) {
    batchContext.contextSupabase = client;
  }
  return client;
}

export async function processAnalyticsEvent(
  request: NextRequest,
  input: AnalyticsEventRequest,
  batchContext?: EventBatchContext
): Promise<ProcessEventResult> {
  if (
    input.source !== 'server' &&
    isBotUserAgent(request.headers.get('user-agent'))
  ) {
    logger.debug({ message: 'Skipped crawler analytics event' });
    return { ok: true, eventId: input.event_id };
  }

  const rawEventType = input.event_type ?? input.event_name ?? '';
  const eventType = normalizeEventType(rawEventType) ?? rawEventType;
  const eventData = buildAnalyticsEventData(input, eventType);
  const eventTimestamp = input.timestamp ?? new Date().toISOString();
  const durableEnqueue = isEventPipelineEnqueueEnabled();
  let responseEventId = input.event_id;

  if (durableEnqueue) {
    const pageUrl =
      input.page_url ?? request.headers.get('referer') ?? undefined;
    const contextKey = `${input.merchant_id}\0${pageUrl ?? ''}`;
    let context = batchContext?.ingressContexts.get(contextKey);
    if (!context) {
      const contextSupabase = await getContextSupabase(batchContext);
      context = await resolveEventIngressContext({
        merchantId: input.merchant_id,
        pageUrl,
        request,
        supabase: contextSupabase,
      });
      batchContext?.ingressContexts.set(contextKey, context);
    }

    if (!context.ok) {
      return {
        ok: false,
        status: context.code === 'merchant_mismatch' ? 403 : 500,
        body: { code: context.code, error: 'Failed to resolve event context' },
      };
    }
    if (!context.verified && !isUnverifiedEventTelemetryEnabled()) {
      return {
        ok: false,
        status: 403,
        body: { error: 'Unverified merchant context' },
      };
    }

    responseEventId = input.event_id ?? `evt_${crypto.randomUUID()}`;
    const eventSupabase = await createEventIngressClient({
      eventId: responseEventId,
      eventName: toClientAnalyticsDomainEventName(
        eventType,
        context.trustLevel
      ),
      eventTimestamp,
      eventType,
      kind: 'analytics',
      merchantId: context.merchantId,
      producer: input.source === 'mobile_app' ? 'mobile' : 'web',
      source: input.source ?? 'web',
      trustLevel: context.trustLevel,
    });

    try {
      await recordAnalyticsDomainEvent(eventSupabase, {
        deliveryData: minimizeDeliveryData(
          deliveryData(input, request),
          eventType,
          context.trustLevel
        ),
        eventData,
        eventName: toClientAnalyticsDomainEventName(
          eventType,
          context.trustLevel
        ),
        eventTimestamp,
        eventType,
        externalEventId: responseEventId,
        merchantId: context.merchantId,
        requestId: request.headers.get('x-request-id') ?? undefined,
        source: input.source ?? 'web',
        trustLevel: context.trustLevel,
      });
    } catch (error) {
      if (isLegacyAnalyticsFanoutDisabled()) throw error;
      logger.warn({
        error,
        message:
          'Durable analytics enqueue failed; preserving the event through the legacy shadow path',
      });
      const { error: legacyError } = await storeLegacyEvent(
        eventSupabase,
        { ...input, event_id: responseEventId },
        eventType,
        eventData,
        eventTimestamp
      );
      if (legacyError) throw legacyError;
    }
  } else {
    const eventSupabase = await createEventIngressClient({
      eventId: responseEventId ?? '',
      eventName: `analytics.${eventType}.legacy.v1`,
      eventTimestamp,
      eventType,
      kind: 'analytics',
      merchantId: input.merchant_id,
      producer: input.source === 'mobile_app' ? 'mobile' : 'web',
      source: input.source ?? 'web',
      trustLevel: 'anonymous_client',
    });
    const { error } = await storeLegacyEvent(
      eventSupabase,
      input,
      eventType,
      eventData,
      eventTimestamp
    );
    if (error) {
      logger.error({ error, message: 'Failed to store analytics event' });
      return {
        ok: false,
        status: 500,
        body: { error: 'Failed to store event' },
      };
    }
  }

  if (
    eventType !== 'purchase' &&
    eventType !== 'place_order' &&
    isConversionEvent(eventType) &&
    !isLegacyAnalyticsFanoutDisabled() &&
    clientMarketingTargets({
      analytics: input.analytics_consent,
      marketing: input.marketing_consent,
    }).length > 0
  ) {
    let verifiedFanoutMerchantId: string | null;
    if (batchContext?.legacyFanoutMerchants.has(input.merchant_id)) {
      verifiedFanoutMerchantId =
        batchContext.legacyFanoutMerchants.get(input.merchant_id) ?? null;
    } else {
      const contextSupabase = await getContextSupabase(batchContext);
      verifiedFanoutMerchantId = await resolveLegacyFanoutContext({
        merchantId: input.merchant_id,
        request,
        supabase: contextSupabase,
      });
      batchContext?.legacyFanoutMerchants.set(
        input.merchant_id,
        verifiedFanoutMerchantId
      );
    }

    if (verifiedFanoutMerchantId) {
      const resolvedMerchantId = verifiedFanoutMerchantId;
      const fanoutEventId =
        responseEventId ??
        `evt_${Date.now()}_${crypto.randomUUID().replace(/-/g, '')}`;
      const fanoutEvent = buildLegacyAdPlatformFanoutEvent({
        request,
        input,
        eventType,
        eventId: fanoutEventId,
        resolvedMerchantId,
      });
      after(async () => {
        if (isLegacyAnalyticsFanoutDisabled()) return;
        try {
          await trustedServerAdPlatformFanout(
            createServiceClient('event-pipeline'),
            resolvedMerchantId,
            fanoutEvent
          );
        } catch {
          logger.error({
            message: 'CAPI fan-out error after response',
          });
        }
      });
    }
  }

  return { ok: true, eventId: responseEventId };
}

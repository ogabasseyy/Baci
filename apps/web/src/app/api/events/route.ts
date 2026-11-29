import { after, type NextRequest, NextResponse } from 'next/server';
import { trustedServerAdPlatformFanout } from '@/lib/analytics/trusted-server-ad-platform-fanout';
import { isLegacyAnalyticsFanoutDisabled } from '@/lib/events/event-pipeline-config';
import { isEventTimestampWithinWindow } from '@/lib/events/event-timestamp-window';
import { readBoundedJsonBody } from '@/lib/events/read-bounded-json-body';
import { logger } from '@/lib/logger';
import { createServiceClient } from '@/lib/supabase/service';
import { analyticsEventRequestSchema } from '@/schemas/analytics-event';
import { analyticsEventBatchRequestSchema } from '@/schemas/analytics-event-batch';
import {
  createEventBatchContext,
  type LegacyFanoutTask,
  processAnalyticsEvent,
} from './process-analytics-event';

const MAX_EVENT_BYTES = 64 * 1024;

type BatchItemOutcome =
  | { index: number; ok: true; event_id: string | null }
  | {
      index: number;
      ok: false;
      status: number;
      error: string;
      code?: string;
    };

function scheduleLegacyFanout(task: LegacyFanoutTask | undefined) {
  if (!task) return;
  const { resolvedMerchantId, fanoutEvent } = task;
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

export async function POST(request: NextRequest) {
  const bodyResult = await readBoundedJsonBody(request, MAX_EVENT_BYTES);
  if (!bodyResult.ok && bodyResult.reason === 'too_large') {
    return NextResponse.json(
      { error: 'Event payload too large' },
      { status: 413 }
    );
  }
  if (!bodyResult.ok) {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const body = bodyResult.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid input' }, { status: 400 });
  }

  const raw = body as Record<string, unknown>;
  if ('events' in raw) {
    return handleBatchEvents(request, body);
  }

  if (!(raw.event_type || raw.event_name) || !raw.merchant_id) {
    return NextResponse.json(
      { error: 'Missing required fields: event_type and merchant_id' },
      { status: 400 }
    );
  }

  const parsed = analyticsEventRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { code: 'invalid_input', error: 'Invalid input' },
      { status: 400 }
    );
  }

  const input = parsed.data;
  if (input.timestamp && !isEventTimestampWithinWindow(input.timestamp)) {
    return NextResponse.json(
      { error: 'Event timestamp outside allowed window' },
      { status: 400 }
    );
  }

  try {
    const result = await processAnalyticsEvent(request, input);
    if (!result.ok) {
      return NextResponse.json(result.body, { status: result.status });
    }
    scheduleLegacyFanout(result.legacyFanout);
    return NextResponse.json({ success: true, event_id: result.eventId });
  } catch (error) {
    logger.error({ error, message: 'Event tracking error' });
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

async function handleBatchEvents(request: NextRequest, body: unknown) {
  const parsed = analyticsEventBatchRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { code: 'invalid_input', error: 'Invalid input' },
      { status: 400 }
    );
  }

  const { events } = parsed.data;
  for (const input of events) {
    if (input.timestamp && !isEventTimestampWithinWindow(input.timestamp)) {
      return NextResponse.json(
        { error: 'Event timestamp outside allowed window' },
        { status: 400 }
      );
    }
  }

  const batchContext = createEventBatchContext();
  const outcomes: BatchItemOutcome[] = [];
  const eventIds: Array<string | null> = [];
  let succeededCount = 0;

  for (const [index, input] of events.entries()) {
    try {
      const result = await processAnalyticsEvent(request, input, batchContext);
      if (!result.ok) {
        outcomes.push({
          index,
          ok: false,
          status: result.status,
          error: result.body.error,
          ...(result.body.code ? { code: result.body.code } : {}),
        });
        eventIds.push(null);
        continue;
      }
      scheduleLegacyFanout(result.legacyFanout);
      const eventId = result.eventId ?? null;
      outcomes.push({ index, ok: true, event_id: eventId });
      eventIds.push(eventId);
      succeededCount += 1;
    } catch (error) {
      logger.error({ error, message: 'Event tracking error' });
      outcomes.push({
        index,
        ok: false,
        status: 500,
        error: 'Internal server error',
      });
      eventIds.push(null);
    }
  }

  const failedOutcomes = outcomes.filter(
    (outcome): outcome is Extract<BatchItemOutcome, { ok: false }> =>
      !outcome.ok
  );

  if (failedOutcomes.length === 0) {
    return NextResponse.json({
      success: true,
      processed: succeededCount,
      event_ids: eventIds,
      results: outcomes,
    });
  }

  if (succeededCount > 0) {
    return NextResponse.json(
      {
        success: false,
        processed: succeededCount,
        failed: failedOutcomes.length,
        event_ids: eventIds,
        results: outcomes,
      },
      { status: 207 }
    );
  }

  const [firstFailure] = failedOutcomes;
  return NextResponse.json(
    {
      success: false,
      processed: 0,
      failed: failedOutcomes.length,
      error: firstFailure.error,
      ...(firstFailure.code ? { code: firstFailure.code } : {}),
      results: outcomes,
    },
    { status: firstFailure.status }
  );
}

import { NextResponse } from 'next/server';
import { getMerchantInboxBindings } from '@/lib/chatwoot/merchant-inbox-config';
import { MERCHANT_INBOX_REQUEST_TIMEOUT_MS } from '@/lib/chatwoot/merchant-inbox-provider-read';
import { deliverSantaSavingsCase } from '@/lib/chatwoot/santa-savings-review';
import { createSantaSavingsReviewQueue } from '@/lib/chatwoot/santa-savings-review-queue';
import { logger } from '@/lib/logger';
import { santaReviewEntrySchema } from '@/schemas/santa-savings-review';

export const maxDuration = 60;
// Run one parallel batch to leave space for provider and database calls.
const DELIVERY_BATCH_SIZE = 4;
const DELIVERY_HEADROOM_MS = 5_000;
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

function reviewResponse(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, {
    status,
    headers: NO_STORE_HEADERS,
  });
}

function reportFailure(stage: string, error: unknown, goalId?: string) {
  // Campaign eligibility errors belong to customer RPCs. The worker keeps the
  // stage and SQLSTATE-shaped code for triage because raw error text can contain
  // customer data or provider details.
  const code =
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^[0-9A-Z]{5}$/.test(error.code)
      ? error.code
      : undefined;
  logger.error({
    message: 'Santa Savings staff delivery failed',
    stage,
    code,
    goalId,
  });
}

// Disable Next.js's default delegation of HEAD to the worker.
export function HEAD(_request: Request) {
  return new Response(null, {
    status: 405,
    headers: { ...NO_STORE_HEADERS, Allow: 'GET' },
  });
}

// Vercel Cron invokes scheduled routes with GET and the CRON_SECRET bearer.
export async function GET(request: Request) {
  const deadline =
    performance.now() + maxDuration * 1_000 - DELIVERY_HEADROOM_MS;
  const queue = createSantaSavingsReviewQueue(request.headers);
  if (!queue) {
    return reviewResponse({ error: 'Unauthorized' }, 401);
  }
  try {
    const bindings = new Map(
      getMerchantInboxBindings().map((binding) => [binding.merchantId, binding])
    );
    const merchantIds = Array.from(bindings.keys());
    const bindingCheck = queue
      .findUnboundPending(merchantIds)
      .then((data) => {
        if (!data) return;
        logger.error({
          message: 'Pending Santa Savings case has no staff inbox binding',
          merchantId: data.merchant_id,
        });
        return 'missing_binding';
      })
      .catch((error: unknown) => {
        reportFailure('check_staff_bindings', error);
        return 'binding_check_failed';
      });
    if (!merchantIds.length) {
      const bindingStatus = await bindingCheck;
      if (!bindingStatus) {
        logger.warn({
          message: 'Santa Savings staff delivery has no configured inbox',
        });
      }
      return reviewResponse(
        {
          delivered: 0,
          pending: 0,
          failed: 0,
          ...(bindingStatus ? { bindingStatus } : { status: 'not_configured' }),
        },
        bindingStatus ? 503 : 200
      );
    }
    const { data, error } = await queue.list(merchantIds, DELIVERY_BATCH_SIZE);
    if (error) throw error;

    let delivered = 0;
    let pending = 0;
    let failed = 0;
    let quarantined = 0;
    let skipped = 0;
    let missingListedBinding = false;
    const skipUnboundCase = (merchantId: string) => {
      skipped++;
      missingListedBinding = true;
      logger.warn({
        message: 'Listed Santa Savings case has no staff inbox binding',
        merchantId,
      });
    };
    const rows = data ?? [];
    const deliver = async (row: (typeof rows)[number]) => {
      let stage = 'validate_entry';
      try {
        const binding = bindings.get(row.merchant_id);
        if (!binding) return skipUnboundCase(row.merchant_id);
        if (performance.now() + MERCHANT_INBOX_REQUEST_TIMEOUT_MS > deadline) {
          pending++;
          return;
        }
        const scope = { goalId: row.goal_id, merchantId: binding.merchantId };
        const parsed = santaReviewEntrySchema.safeParse(row);
        if (!parsed.success) {
          stage = 'quarantine_case';
          if (await queue.quarantine(scope)) {
            quarantined++;
            logger.error({
              message: 'Quarantined malformed Santa Savings staff case',
              goalId: row.goal_id,
            });
          } else {
            skipped++;
          }
          return;
        }
        const entry = parsed.data;
        stage = 'advance_queue';
        if (!(await queue.rotate(scope))) {
          skipped++;
          return;
        }
        stage = 'deliver_case';
        const delivery = await deliverSantaSavingsCase(
          binding,
          entry,
          () => queue.reserve(scope, entry.chatwoot_attempted_at),
          deadline
        );
        if (delivery === 'binding_mismatch') {
          return skipUnboundCase(entry.merchant_id);
        }
        if (delivery === null) {
          pending++;
          return;
        }
        stage = 'save_case_id';
        if (await queue.markDelivered(scope, delivery)) {
          delivered++;
        } else {
          skipped++;
        }
      } catch (error) {
        failed++;
        reportFailure(stage, error, row.goal_id);
      }
    };
    await Promise.all(rows.map(deliver));
    if (pending)
      logger.warn({ message: 'Santa Savings staff delivery pending', pending });
    const probedBindingStatus = await bindingCheck;
    const bindingStatus = missingListedBinding
      ? 'missing_binding'
      : probedBindingStatus;
    const counts = {
      delivered,
      pending,
      failed,
      ...(quarantined > 0 && { quarantined }),
      ...(skipped > 0 && { skipped }),
      ...(bindingStatus && { bindingStatus }),
    };
    const deliveryFailure = failed > 0 || quarantined > 0;
    const status = bindingStatus ? 503 : deliveryFailure ? 500 : 200;
    if (delivered > 0 && status !== 200) {
      logger.error({
        message: 'Santa Savings staff delivery partially failed',
        ...counts,
      });
      return reviewResponse({ ...counts, status: 'partial_failure' }, status);
    }
    if (quarantined > 0 && !failed && !bindingStatus) {
      return reviewResponse({ ...counts, status: 'quarantined_cases' }, status);
    }
    return reviewResponse(counts, status);
  } catch (error) {
    reportFailure('list_cases', error);
    return reviewResponse(
      { error: 'Could not process Santa Savings reviews' },
      500
    );
  }
}

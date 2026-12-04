import { NextResponse } from 'next/server';
import { getMerchantInboxBindings } from '@/lib/chatwoot/merchant-inbox-config';
import { deliverSantaSavingsCase } from '@/lib/chatwoot/santa-savings-review';
import { createSantaSavingsReviewQueue } from '@/lib/chatwoot/santa-savings-review-queue';
import { logger } from '@/lib/logger';
import { santaReviewEntrySchema } from '@/schemas/santa-savings-review';

export const maxDuration = 60;
const DELIVERY_CONCURRENCY = 4;
const DELIVERY_BATCH_SIZE = 2 * DELIVERY_CONCURRENCY;

function reportFailure(stage: string, error: unknown, goalId?: string) {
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

export async function GET(request: Request) {
  const queue = createSantaSavingsReviewQueue(request.headers);
  if (!queue) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const bindings = new Map(
      getMerchantInboxBindings().map((binding) => [binding.merchantId, binding])
    );
    if (!bindings.size) {
      logger.warn({
        message: 'Santa Savings staff delivery has no configured inbox',
      });
      return NextResponse.json({
        delivered: 0,
        pending: 0,
        failed: 0,
        status: 'not_configured',
      });
    }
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
    const { data, error } = await queue.list(merchantIds, DELIVERY_BATCH_SIZE);
    if (error) throw error;

    let delivered = 0;
    let pending = 0;
    let failed = 0;
    const rows = data ?? [];
    const deliver = async (row: (typeof rows)[number]) => {
      let stage = 'advance_queue';
      try {
        const binding = bindings.get(row.merchant_id);
        if (!binding) return;
        const parsed = santaReviewEntrySchema.safeParse(row);
        // Rotate malformed rows too, so they cannot block valid cases.
        const touch = await queue.rotate(row.goal_id);
        if (touch.error) throw touch.error;
        stage = 'validate_entry';
        if (!parsed.success) throw parsed.error;
        const entry = parsed.data;
        stage = 'deliver_case';
        const conversationId = await deliverSantaSavingsCase(
          binding,
          entry,
          () => queue.reserve(entry.goal_id, entry.chatwoot_attempted_at)
        );
        if (conversationId === null) {
          pending++;
          return;
        }
        stage = 'save_case_id';
        const saved = await queue.markDelivered(entry.goal_id, conversationId);
        if (saved.error) throw saved.error;
        delivered++;
      } catch (error) {
        failed++;
        reportFailure(stage, error, row.goal_id);
      }
    };
    for (let offset = 0; offset < rows.length; offset += DELIVERY_CONCURRENCY) {
      await Promise.all(
        rows.slice(offset, offset + DELIVERY_CONCURRENCY).map(deliver)
      );
    }
    if (pending)
      logger.warn({ message: 'Santa Savings staff delivery pending', pending });
    const bindingStatus = await bindingCheck;
    const counts = {
      delivered,
      pending,
      failed,
      ...(bindingStatus && { bindingStatus }),
    };
    if (delivered > 0 && (failed > 0 || bindingStatus)) {
      logger.error({
        message: 'Santa Savings staff delivery partially failed',
        ...counts,
      });
      return NextResponse.json(
        { ...counts, status: 'partial_failure' },
        { status: 207 }
      );
    }
    return NextResponse.json(counts, {
      status: failed > 0 ? 500 : bindingStatus ? 503 : 200,
    });
  } catch (error) {
    reportFailure('list_cases', error);
    return NextResponse.json(
      { error: 'Could not process Santa Savings reviews' },
      { status: 500 }
    );
  }
}

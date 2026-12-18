import { after, type NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { confirmQuizAdmissionLaunch } from '@/lib/quiz/confirm-quiz-admission-launch';
import { publishMerchantQuizEventsSnapshot } from '@/lib/quiz/publish-merchant-quiz-events-snapshot';
import { quizArchiveLaunchApprovalRequired } from '@/lib/quiz/quiz-archive-launch-approval';
import { pendingEdgeProvisioning } from '@/lib/quiz/quiz-edge-provision-response';
import {
  merchantQuizActivationRequestSchema,
  merchantQuizActivationV2RequestSchema,
} from '@/schemas/quiz';
import {
  activateMerchantQuizDraft,
  authorizeMerchantQuizRequest,
  recordMerchantQuizAnswerKeyReview,
} from '../generate/quiz-generate-helpers';
import {
  findLaunchedMerchantQuizV2,
  launchMerchantQuizDraftV2,
} from './quiz-launch-v2';

/**
 * Opens a reviewed quiz DRAFT into an active event. Deliberately a separate
 * path from POST /api/merchant/quiz/generate: the proxy rate-limits by path,
 * and the Gemma generation route is throttled hard (expensive AI call). Sharing
 * that bucket meant an admin who generated a few drafts then clicked "Open now"
 * could be 429'd on the activation itself.
 */
export async function POST(request: NextRequest) {
  const context = await authorizeMerchantQuizRequest(request);
  if (context instanceof NextResponse) {
    return context;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const parsedV2 = merchantQuizActivationV2RequestSchema.safeParse(body);
  if (parsedV2.success) {
    const scheduleEdgeSnapshotSync = () => {
      const syncEdgeSnapshot = async () => {
        let reason: string | undefined;
        try {
          const outcome = await publishMerchantQuizEventsSnapshot(
            context.supabase,
            context.merchantId,
            { timeoutMs: 2_000 }
          );
          if (outcome.pushed) return;
          reason = outcome.reason;
        } catch {
          reason = 'unexpected_error';
        }
        logger.warn({
          event: 'quiz_edge_events_snapshot_activate_error',
          message: 'Best-effort edge events snapshot sync failed on activation',
          merchantId: context.merchantId,
          reason: reason ?? 'unknown_failure',
        });
      };
      try {
        after(syncEdgeSnapshot);
      } catch {
        void syncEdgeSnapshot();
      }
    };
    const reviewRecorded = await recordMerchantQuizAnswerKeyReview(
      context.supabase,
      parsedV2.data.eventId,
      context.merchantId,
      parsedV2.data.answerKeyReview.questions
    );
    if (!reviewRecorded) {
      const alreadyLaunched = await findLaunchedMerchantQuizV2({
        eventId: parsedV2.data.eventId,
        merchantId: context.merchantId,
        supabase: context.supabase,
      });
      if (alreadyLaunched) {
        await confirmQuizAdmissionLaunch(parsedV2.data);
        scheduleEdgeSnapshotSync();
        return NextResponse.json({ event: alreadyLaunched }, { status: 200 });
      }
      return NextResponse.json(
        {
          code: 'QUIZ_ANSWER_KEY_REVIEW_REQUIRED',
          error: 'Review every correct answer before launching this quiz',
        },
        { status: 400 }
      );
    }
    const launched = await launchMerchantQuizDraftV2({
      input: parsedV2.data,
      merchantId: context.merchantId,
      supabase: context.supabase,
    });
    if (!launched.ok) {
      if (launched.code === pendingEdgeProvisioning.code) {
        return NextResponse.json(
          { code: launched.code, error: launched.message },
          {
            status: 503,
            headers: {
              'Cache-Control': 'no-store',
              'Retry-After': launched.retryAfter ?? '5',
            },
          }
        );
      }
      return NextResponse.json(
        { code: launched.code, error: launched.message },
        {
          status:
            launched.code === quizArchiveLaunchApprovalRequired.failure.code
              ? 403
              : 400,
        }
      );
    }
    scheduleEdgeSnapshotSync();
    return NextResponse.json({ event: launched.event }, { status: 200 });
  }

  if (
    body !== null &&
    typeof body === 'object' &&
    ('timing' in body ||
      'mode' in body ||
      'rulesVersion' in body ||
      'timePerQuestionSeconds' in body ||
      'timerMode' in body ||
      'backendMode' in body)
  ) {
    return NextResponse.json(
      {
        code: 'INVALID_INPUT',
        error: parsedV2.error.issues[0]?.message ?? 'Invalid input',
      },
      { status: 400 }
    );
  }

  // Legacy v1 quizzes (contract_version = 1) are intentionally exempt from the
  // v2 Cloudflare edge events snapshot (`contract_version = 2` only).
  const parsed = merchantQuizActivationRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid input', code: 'INVALID_INPUT' },
      { status: 400 }
    );
  }

  const reviewRecorded = await recordMerchantQuizAnswerKeyReview(
    context.supabase,
    parsed.data.eventId,
    context.merchantId,
    parsed.data.answerKeyReview.questions
  );
  if (!reviewRecorded) {
    const alreadyActivatedEvent = await activateMerchantQuizDraft(
      context.supabase,
      parsed.data.eventId,
      context.merchantId,
      parsed.data.endsAt ?? null
    );
    if (alreadyActivatedEvent) {
      return NextResponse.json(
        { event: alreadyActivatedEvent },
        { status: 200 }
      );
    }

    return NextResponse.json(
      {
        error: 'Review every correct answer before opening this quiz',
        code: 'QUIZ_ANSWER_KEY_REVIEW_REQUIRED',
      },
      { status: 400 }
    );
  }

  const activatedEvent = await activateMerchantQuizDraft(
    context.supabase,
    parsed.data.eventId,
    context.merchantId,
    parsed.data.endsAt ?? null
  );
  if (!activatedEvent) {
    return NextResponse.json(
      { error: 'Failed to open quiz event', code: 'QUIZ_ACTIVATION_FAILED' },
      { status: 400 }
    );
  }

  return NextResponse.json({ event: activatedEvent }, { status: 200 });
}

import 'server-only';

import { logger } from '@/lib/logger';
import type { MerchantQuizActivationV2Input } from '@/schemas/quiz';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from './quiz-edge-config';

const CONFIRMATION_TIMEOUT_MS = 5_000;

/** Refreshes admission state after Postgres commits a launch. The Worker alarm retries on failure. */
export async function confirmQuizAdmissionLaunch({
  admissionSettlementVersion,
  backendMode,
  eventId,
  mode,
}: Pick<
  MerchantQuizActivationV2Input,
  'admissionSettlementVersion' | 'backendMode' | 'eventId' | 'mode'
>): Promise<void> {
  if (
    admissionSettlementVersion !== 'v2_edge_manifest' ||
    backendMode !== 'edge_rooms' ||
    mode !== 'live'
  )
    return;

  const workerUrl = getQuizEdgeWorkerUrl();
  const secret = getQuizInternalCoordinatorSecret();
  if (!workerUrl || !secret) return;

  try {
    const response = await fetch(`${workerUrl}/api/quiz/admin/heartbeat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ eventId, refreshAdmissionSource: true }),
      redirect: 'error',
      signal: AbortSignal.timeout(CONFIRMATION_TIMEOUT_MS),
    });
    if (response.ok) return;
    logger.warn({
      event: 'quiz_admission_launch_confirmation_failed',

      message: 'Quiz admission source confirmation will retry in the Worker.',
      eventId,
      status: response.status,
    });
  } catch {
    logger.warn({
      event: 'quiz_admission_launch_confirmation_failed',

      message: 'Quiz admission source confirmation will retry in the Worker.',
      eventId,
    });
  }
}

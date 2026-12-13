import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import type { Database } from '@/types/supabase';
import {
  deliverQuizGoLivePush,
  type QuizPushRpcClient,
} from './deliver-quiz-go-live-push';
import { hasTableWatermarkChanged } from './quiz-sweep-boundary-state';
import type {
  QuizSweepWatermarks,
  QuizTableSweepWatermark,
} from './quiz-sweep-watermarks';
import {
  resetQuizEdgeWebPublisher,
  runQuizEdgeWebPublisher,
} from './run-quiz-edge-web-publisher';
import { createQuizGoLivePushWorker } from './run-quiz-go-live-push-worker';

type Client = SupabaseClient<Database>;

let previousPushEventWatermark: QuizTableSweepWatermark | undefined;
let runPushWorker = newPushWorker();

function newPushWorker() {
  return createQuizGoLivePushWorker(
    (client: Client) =>
      deliverQuizGoLivePush(client as unknown as QuizPushRpcClient),
    () => performance.now(),
    (message) => logger.warn({ message })
  );
}

export function resetQuizVpsPublication() {
  resetQuizEdgeWebPublisher();
  previousPushEventWatermark = undefined;
  runPushWorker = newPushWorker();
}

export async function runQuizVpsPublication(
  client: Client,
  {
    force,
    promoted,
    wait,
    watermarks,
  }: {
    force: boolean;
    promoted: boolean;
    wait: boolean;
    watermarks: QuizSweepWatermarks;
  }
) {
  const publication = runQuizEdgeWebPublisher(
    client,
    force,
    watermarks,
    wait
  ).catch(() =>
    logger.warn({ message: 'Quiz Edge web publisher task failed' })
  );
  let push: Promise<void> | undefined;
  if (process.env.QUIZ_GO_LIVE_PUSH_ENABLED === 'true') {
    const observed = watermarks.events;
    const eventChanged =
      observed.status !== 'error' &&
      previousPushEventWatermark !== undefined &&
      hasTableWatermarkChanged(previousPushEventWatermark, observed);
    if (observed.status !== 'error') previousPushEventWatermark = observed;

    // Reuse the event probe for immediate and DB-clock promotions. The
    // counter also catches promotions made by this sweep after its probe.
    push = runPushWorker(promoted || eventChanged, client);
  }
  if (wait) await Promise.all([publication, push]);
}

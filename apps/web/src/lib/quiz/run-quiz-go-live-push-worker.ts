import {
  type deliverQuizGoLivePush,
  QUIZ_PUSH_BATCH_SIZE,
} from './deliver-quiz-go-live-push';

type DrainResult = Awaited<ReturnType<typeof deliverQuizGoLivePush>>;

const IDLE_RECOVERY_INTERVAL_MS = 60_000;
const MINIMUM_DRAIN_INTERVAL_MS = 1_000;

export function createQuizGoLivePushWorker<Context>(
  drain: (context: Context) => Promise<DrainResult>,
  now: () => number,
  warn: (message: string) => void
) {
  let active = false;
  let dirty = false;
  let nextProbe = 0;
  let nextAllowed = 0;
  return async function runQuizGoLivePushWorker(
    wake: boolean,
    context: Context
  ) {
    dirty ||= wake;
    const tick = now();
    if (active || tick < nextAllowed || (!dirty && tick < nextProbe)) return;
    active = true;
    dirty = false;
    try {
      const result = await drain(context);
      if (result?.failedCompletions) {
        warn('Quiz push dispatch completion failed');
      }
      if (
        result &&
        (result.outcomes.unknown > 0 ||
          (result.claimed > 0 && result.outcomes.accepted === 0))
      ) {
        const { accepted, rejected, unknown } = result.outcomes;
        warn(
          `Quiz push outcomes: ${accepted} accepted, ${rejected} rejected, ${unknown} unknown`
        );
      }
      dirty ||= result?.claimed === QUIZ_PUSH_BATCH_SIZE;
      nextAllowed =
        now() +
        (result === null
          ? IDLE_RECOVERY_INTERVAL_MS
          : MINIMUM_DRAIN_INTERVAL_MS);
    } catch {
      // A claim or provider outage must not stall deadline maintenance.
      warn('Quiz push claim processing failed');
      nextAllowed = now() + IDLE_RECOVERY_INTERVAL_MS;
    } finally {
      nextProbe = now() + IDLE_RECOVERY_INTERVAL_MS;
      active = false;
    }
  };
}

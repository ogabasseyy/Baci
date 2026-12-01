import 'server-only';

import { beginPiggyvestPetrockSubmission } from './petrock-lookup-state';
import { isRetryablePetrockStateWriteError } from './retry-petrock-state-write';

type BeginStart = Parameters<typeof beginPiggyvestPetrockSubmission>[0];

/** Attempts in all, the first included. */
export const PETROCK_WALLET_BEGIN_ATTEMPTS = 3;

/**
 * Records a wallet-paid Petrock submission, replaying the same submission
 * (same reference) when the answer is lost. The database answers a replay of
 * a submission it already recorded as done, so a begin that committed but
 * whose response never arrived is confirmed here and the order goes ahead,
 * instead of leaving the lookup 'provider_submitting' with no order and a
 * payment no step refunds (Codex P1). A definite refusal is never replayed.
 */
export async function beginPiggyvestPetrockSubmissionWithReplay(
  start: BeginStart,
  begin: (start: BeginStart) => Promise<void> = beginPiggyvestPetrockSubmission
) {
  for (let attempt = 1; ; attempt++) {
    try {
      await begin(start);
      return;
    } catch (error) {
      if (
        attempt >= PETROCK_WALLET_BEGIN_ATTEMPTS ||
        !isRetryablePetrockStateWriteError(error)
      )
        throw error;
    }
  }
}

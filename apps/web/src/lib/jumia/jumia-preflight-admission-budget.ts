import 'server-only';
import type { ProofObservationPortBudget as Budget } from './jumia-preflight-proof-observation-fence';

export type JumiaPreflightAdmissionBudget = () => Budget | null;

/** A sealed cap may only narrow, never revive or replace the caller budget. */
export function narrowJumiaPreflightAdmissionBudget(
  original: Budget,
  open: JumiaPreflightAdmissionBudget | undefined
): Budget | null {
  if (original.isCurrent() !== true) return null;
  if (open === undefined) return original;
  if (typeof open !== 'function') return null;
  const cap = open();
  if (
    !cap ||
    !(cap.signal instanceof AbortSignal) ||
    !Number.isFinite(cap.deadline) ||
    typeof cap.isCurrent !== 'function'
  )
    return null;

  const deadline = Math.min(original.deadline, cap.deadline);
  const signal = AbortSignal.any([original.signal, cap.signal]);
  let lastNow = -1;
  let closed = false;
  const isCurrent = () => {
    if (closed) return false;
    const current = original.isCurrent() === true && cap.isCurrent() === true;
    const now = performance.now();
    closed =
      !current ||
      signal.aborted ||
      !Number.isFinite(now) ||
      now < 0 ||
      now < lastNow ||
      now >= deadline;
    lastNow = now;
    return !closed;
  };
  return isCurrent() ? Object.freeze({ deadline, signal, isCurrent }) : null;
}

import 'server-only';

import { createJumiaPreflightSchedulerClient } from './jumia-preflight-scheduler-client';
import { reserveJumiaRequestSlot } from './jumia-quota-client';
import { runJumiaPreflightPage } from './run-jumia-preflight-page';

type Scheduler = NonNullable<
  ReturnType<typeof createJumiaPreflightSchedulerClient>
>;
type Work = Extract<
  Awaited<ReturnType<Scheduler['claim']>>,
  { kind: 'claimed' }
>;
type Target = Readonly<
  Pick<
    Work['claim'],
    'environment' | 'integrationId' | 'authorizationId' | 'businessClientCode'
  >
>;
type PageGet = Parameters<typeof runJumiaPreflightPage>[2]['getPage'];
type Budget = Parameters<typeof runJumiaPreflightPage>[1];
type PageTransition = Awaited<ReturnType<typeof runJumiaPreflightPage>>;
type FinishTransition = Parameters<Work['finish']>[0];
type Input = Readonly<{
  headers: Headers;
  environment: Target['environment'];
  budget: Budget;
  /** Already prepared safe-read boundary: match the exact target or refuse it.
   * Dispatch at most one GET; no credential refresh, redirection or retry. */
  getPage: (
    target: Target,
    ...args: Parameters<PageGet>
  ) => ReturnType<PageGet>;
}>;
type Result = {
  kind:
    | 'unauthorized'
    | 'idle'
    | 'unavailable'
    | 'interrupted'
    | 'applied'
    | 'stale'
    | 'indeterminate';
};

const MAX_TIMER_MS = 2_147_483_647;
const LEASE_GUARD_MS = 1_000;
const DEFER_SECONDS = 30;

function toFinishTransition(page: PageTransition): FinishTransition {
  switch (page.kind) {
    case 'continue':
      return page;
    case 'defer':
      return { kind: 'defer', delaySeconds: DEFER_SECONDS };
    case 'absent':
    case 'collision':
    case 'blocked':
      return { kind: page.kind };
  }
}

/** One local-only scheduler tick. This helper grants no additional work eligibility. */
export async function runJumiaPreflightTick(input: Input): Promise<Result> {
  const scheduler = createJumiaPreflightSchedulerClient(input.headers);
  if (!scheduler) return { kind: 'unauthorized' };

  const { deadline: taskDeadline, signal: caller } = input.budget;
  let lastMono = performance.now();
  let lastWall = Date.now();
  const taskRemaining = taskDeadline - lastMono;
  if (
    !(caller instanceof AbortSignal) ||
    caller.aborted ||
    !Number.isFinite(lastWall) ||
    !Number.isFinite(lastMono) ||
    lastMono < 0 ||
    !Number.isFinite(taskRemaining) ||
    taskRemaining <= 0 ||
    taskRemaining > MAX_TIMER_MS
  )
    return { kind: 'interrupted' };

  const timeout = new AbortController();
  const signal = AbortSignal.any([caller, timeout.signal]);
  const taskTimer = setTimeout(() => timeout.abort(), Math.ceil(taskRemaining));
  let leaseTimer: ReturnType<typeof setTimeout> | undefined;
  let leaseWall = Number.POSITIVE_INFINITY;
  let deadline = taskDeadline;

  function remaining(): number {
    const mono = performance.now();
    const wall = Date.now();
    if (
      signal.aborted ||
      !Number.isFinite(mono) ||
      !Number.isFinite(wall) ||
      mono < lastMono ||
      wall < lastWall ||
      mono >= deadline ||
      wall >= leaseWall
    ) {
      timeout.abort();
      return 0;
    }
    lastMono = mono;
    lastWall = wall;
    return Math.min(deadline - mono, leaseWall - wall);
  }

  try {
    if (!remaining()) return { kind: 'interrupted' };
    const canDispatch = () => remaining() > 0;
    const work = await scheduler.claim(input.environment, signal, canDispatch);
    if (!remaining()) return { kind: 'interrupted' };
    if (work.kind !== 'claimed') return { kind: work.kind };

    // Date.parse drops fractional milliseconds, never extending SQL's deadline.
    // Sample monotonic first and never extend the translated deadline. The
    // guard only covers modest skew; SQL still owns authoritative finish CAS.
    const { claim } = work;
    leaseWall = Date.parse(claim.deadline) - LEASE_GUARD_MS;
    if (!Number.isFinite(leaseWall)) return { kind: 'interrupted' };
    const leaseRemaining = remaining();
    if (!leaseRemaining) return { kind: 'interrupted' };
    deadline = Math.min(taskDeadline, lastMono + leaseRemaining);
    leaseTimer = setTimeout(() => timeout.abort(), Math.ceil(leaseRemaining));

    const {
      environment,
      integrationId,
      authorizationId,
      businessClientCode,
      checkpoint,
    } = claim;
    const target = Object.freeze({
      environment,
      integrationId,
      authorizationId,
      businessClientCode,
    });
    const transition = await runJumiaPreflightPage(
      { scope: checkpoint.scope, checkpoint },
      { deadline, signal },
      {
        reserve: (budget) =>
          remaining() ? reserveJumiaRequestSlot(budget) : Promise.resolve(null),
        getPage: (query, budget, admit) =>
          remaining()
            ? input.getPage(
                target,
                query,
                budget,
                // The transport can prepare before invoking this synchronously.
                () => canDispatch() && admit() && canDispatch()
              )
            : Promise.resolve({ kind: 'temporary-failure' }),
      }
    );
    if (!remaining()) return { kind: 'interrupted' };

    const kind = await work.finish(
      toFinishTransition(transition),
      signal,
      canDispatch
    );
    // A finish already sent may have committed even if its acknowledgement
    // was lost. Do not reclassify it as an unsent interruption or replay it.
    return {
      kind: kind === 'invalid' || kind === 'used' ? 'unavailable' : kind,
    };
  } finally {
    clearTimeout(taskTimer);
    clearTimeout(leaseTimer);
    timeout.abort();
  }
}

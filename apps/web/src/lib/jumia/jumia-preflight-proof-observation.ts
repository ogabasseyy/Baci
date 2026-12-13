import 'server-only';
import { types } from 'node:util';
import {
  type JumiaPreflightAdmissionBudget,
  narrowJumiaPreflightAdmissionBudget,
} from './jumia-preflight-admission-budget';
import {
  type JumiaPreflightObservationTicket,
  parseJumiaPreflightObservationTicket,
} from './jumia-preflight-observation-ticket';
import {
  type ProofObservationPortBudget as Budget,
  type ProofObservationCallerBudget as CallerBudget,
  createJumiaPreflightProofObservationFence,
} from './jumia-preflight-proof-observation-fence';

type Environment = JumiaPreflightObservationTicket['scope']['environment'];
type Target =
  | Readonly<{ kind: 'enrollment'; integrationId: string }>
  | Readonly<{ kind: 'accepted-proof'; batchId: string }>;
type Prepared = Readonly<{
  observationId: string;
  grantRevision: string;
  getAdmissionBudget?: JumiaPreflightAdmissionBudget;
  observe: (budget: Budget, admit: () => boolean) => Promise<boolean>;
}>;
type Receipt = Readonly<{
  receiptId: string;
  batchId: string;
  environment: Environment;
}>;
type Ports = Readonly<{
  isEnabled: () => boolean;
  authenticateScheduler: (budget: Budget) => Promise<boolean>;
  chooseTarget: (
    environment: Environment,
    budget: Budget
  ) => Promise<Target | null>;
  beginObservation: (
    environment: Environment,
    target: Target,
    budget: Budget
  ) => Promise<unknown>;
  prepareObservation: (
    ticket: JumiaPreflightObservationTicket,
    budget: Budget
  ) => Promise<Prepared | null>;
  reserveObservation: (
    budget: Budget
  ) => Promise<Readonly<{ consume: () => boolean }> | null>;
  recordObservation: (
    ticket: JumiaPreflightObservationTicket,
    budget: Budget
  ) => Promise<unknown>;
  stampReceipt: (receipt: Receipt, budget: Budget) => Promise<unknown>;
}>;
type Input = Readonly<{ environment: Environment; budget: CallerBudget }>;
type Result = Readonly<{
  kind:
    | 'disabled'
    | 'unauthorized'
    | 'unavailable'
    | 'interrupted'
    | 'enrolled'
    | 'stamped'
    | 'receipt-unstamped'
    | 'indeterminate';
}>;

const CANONICAL_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function isCanonicalUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length === 36 &&
    CANONICAL_UUID.test(value)
  );
}

function pinTarget(target: Target | null): Target | null {
  if (target?.kind === 'enrollment') {
    const { integrationId } = target;
    return isCanonicalUuid(integrationId)
      ? Object.freeze({ kind: 'enrollment', integrationId })
      : null;
  }
  if (target?.kind === 'accepted-proof') {
    const { batchId } = target;
    return isCanonicalUuid(batchId)
      ? Object.freeze({ kind: 'accepted-proof', batchId })
      : null;
  }
  return null;
}

function matchesTicket(
  ticket: JumiaPreflightObservationTicket,
  environment: Environment,
  target: Target
): boolean {
  if (ticket.scope.environment !== environment) return false;
  return target.kind === 'enrollment'
    ? ticket.kind === 'enrollment' &&
        ticket.scope.integrationId === target.integrationId
    : ticket.kind === 'accepted-proof' &&
        ticket.scope.batchId === target.batchId;
}

function readObserver(
  prepared: Prepared | null,
  ticket: JumiaPreflightObservationTicket
) {
  if (
    !prepared ||
    typeof prepared !== 'object' ||
    types.isProxy(prepared) ||
    Object.getPrototypeOf(prepared) !== Object.prototype
  ) {
    return null;
  }
  const field = (key: keyof Prepared): unknown =>
    Object.getOwnPropertyDescriptor(prepared, key)?.value;
  const dispatch = field('observe');
  const open = field('getAdmissionBudget');
  const count = typeof open === 'function' ? 4 : 3;
  return Reflect.ownKeys(prepared).length === count &&
    field('observationId') === ticket.observationId &&
    field('grantRevision') === ticket.grantRevision &&
    typeof dispatch === 'function'
    ? {
        dispatch: dispatch as Prepared['observe'],
        open: open as Prepared['getAdmissionBudget'],
      }
    : null;
}

async function observeOnce(
  budget: Budget,
  dispatch: Prepared['observe'],
  stillPrepared: () => boolean,
  consume: () => boolean
): Promise<boolean> {
  let open = true;
  let calls = 0;
  let admitted = false;
  const admit = () => {
    calls += 1;
    if (!open || calls !== 1 || !stillPrepared() || !budget.isCurrent())
      return false;
    try {
      const decision: unknown = consume();
      if (decision instanceof Promise) void decision.catch(() => undefined);
      admitted =
        decision === true &&
        calls === 1 &&
        stillPrepared() &&
        budget.isCurrent();
      return admitted;
    } catch {
      return false;
    }
  };
  let pending: Promise<boolean>;
  try {
    pending = dispatch(budget, admit);
  } finally {
    // No timer or promise race may keep the synchronous admission slot open.
    open = false;
  }
  return (
    (await pending) === true &&
    admitted &&
    calls === 1 &&
    stillPrepared() &&
    budget.isCurrent()
  );
}

/** Private source-only orchestration; trusted ports carry all actual authority. */
export async function runJumiaPreflightProofObservation(
  input: Input,
  ports: Ports
): Promise<Result> {
  let fence: ReturnType<typeof createJumiaPreflightProofObservationFence> =
    null;
  let unresolved: 'indeterminate' | 'receipt-unstamped' | undefined;
  const stopped = (): Result => ({ kind: unresolved ?? 'interrupted' });

  try {
    if (ports.isEnabled() !== true) return { kind: 'disabled' };
    fence = createJumiaPreflightProofObservationFence(input.budget);
    if (!fence) return stopped();
    const authenticated = await fence.invoke((budget) =>
      ports.authenticateScheduler(budget)
    );
    if (authenticated === fence.stopped) return stopped();
    if (authenticated !== true) return { kind: 'unauthorized' };
    const { environment } = input;
    if (environment !== 'staging' && environment !== 'production')
      return { kind: 'unavailable' };

    const selected = await fence.invoke((budget) =>
      ports.chooseTarget(environment, budget)
    );
    if (selected === fence.stopped) return stopped();
    const target = pinTarget(selected);
    if (!target) return { kind: 'unavailable' };
    if (!fence.startObservationWindow()) return stopped();
    const started = await fence.invoke((budget) =>
      ports.beginObservation(environment, target, budget)
    );
    if (started === fence.stopped) return stopped();
    const ticket = parseJumiaPreflightObservationTicket(started);
    if (!ticket || !matchesTicket(ticket, environment, target))
      return { kind: 'unavailable' };
    if (!fence.pinTicket(ticket)) return stopped();

    const prepared = await fence.invoke((budget) =>
      ports.prepareObservation(ticket, budget)
    );
    if (prepared === fence.stopped) return stopped();
    const observer = readObserver(prepared, ticket);
    if (!observer) return { kind: 'unavailable' };
    const { dispatch, open } = observer;
    const stillPrepared = () => {
      const current = readObserver(prepared, ticket);
      return current?.dispatch === dispatch && current.open === open;
    };
    const reservation = await fence.invoke(async (budget) => {
      const admission = narrowJumiaPreflightAdmissionBudget(budget, open);
      return admission
        ? { admission, permit: await ports.reserveObservation(admission) }
        : null;
    });
    if (reservation === fence.stopped) return stopped();
    const consume = reservation?.permit?.consume;
    if (
      !reservation?.admission.isCurrent() ||
      typeof consume !== 'function' ||
      !stillPrepared()
    )
      return { kind: 'unavailable' };
    const observed = await fence.invoke(() =>
      observeOnce(reservation.admission, dispatch, stillPrepared, consume)
    );
    if (observed === fence.stopped) return stopped();
    if (observed !== true || !stillPrepared()) return { kind: 'unavailable' };

    const recorded = await fence.invoke((budget) => {
      // Once called, only an explicit SQL verdict proves the write outcome.
      unresolved = 'indeterminate';
      return ports.recordObservation(ticket, budget);
    });
    if (recorded === fence.stopped) return stopped();
    if (recorded === null) return { kind: 'unavailable' };
    if (
      !isCanonicalUuid(recorded) ||
      recorded === ticket.observationId.toLowerCase()
    ) {
      return { kind: 'indeterminate' };
    }
    if (ticket.kind === 'enrollment') return { kind: 'enrolled' };

    unresolved = 'receipt-unstamped';
    const receipt = Object.freeze({
      receiptId: recorded,
      batchId: ticket.scope.batchId,
      environment,
    });
    const stamped = await fence.invoke((budget) => {
      unresolved = 'indeterminate';
      return ports.stampReceipt(receipt, budget);
    });
    if (stamped === fence.stopped) return stopped();
    if (stamped === true) return { kind: 'stamped' };
    return { kind: stamped === false ? 'receipt-unstamped' : 'indeterminate' };
  } catch {
    if (fence?.signal.aborted) return stopped();
    return { kind: unresolved ?? 'unavailable' };
  } finally {
    fence?.close();
  }
}

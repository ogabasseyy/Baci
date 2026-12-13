import 'server-only';
import { createJumiaWebOperationalObservationExecutor } from './web-operational-observation-executor';
import { observeJumiaOperationalAuthority } from './web-operational-observation-store';
import type { JumiaStockLifecycleSelection } from './web-stock-issued-work';
import { createJumiaWebStockLifecycle } from './web-stock-lifecycle';
import { createJumiaWebStockLifecycleExecutor } from './web-stock-lifecycle-executor';
import { runJumiaWebStockRecoveryStep } from './web-stock-recovery-step';

type Observation = Parameters<typeof observeJumiaOperationalAuthority>[0];
type Lifecycle = Parameters<typeof createJumiaWebStockLifecycle>[0];

/** Composes one already-nominated stock recovery tick. The trusted owner must
 * supply exclusive native sessions and current credentials for each exact
 * operation, and abort the caller signal on any in-flight revocation. The
 * handoff check cannot undo an admitted effect. No nomination, issuance,
 * credential provisioning, or scheduling is performed here. */
export function runJumiaWebStockRecoveryNomination({
  selected,
  signal,
  acquireSession,
  isCurrent,
  loadObservationCredential,
  loadStockCredential,
}: Readonly<{
  selected: JumiaStockLifecycleSelection;
  signal: AbortSignal;
  acquireSession: Lifecycle['acquireSession'];
  isCurrent: Observation['selected']['isCurrent'];
  loadObservationCredential: Observation['loadCredential'];
  loadStockCredential: Lifecycle['loadCredential'];
}>): ReturnType<typeof runJumiaWebStockRecoveryStep> {
  const { read_native_issued_stock_work_hint, readOriginalObservation } =
    createJumiaWebStockLifecycleExecutor(acquireSession);
  const observationStore =
    createJumiaWebOperationalObservationExecutor(acquireSession);
  const { sendIssued, reconcileAccepted } = createJumiaWebStockLifecycle({
    acquireSession,
    loadCredential: loadStockCredential,
  });
  const canHandOff = (
    scope: JumiaStockLifecycleSelection['scope'],
    signal: AbortSignal
  ) => !signal.aborted && isCurrent(scope) === true && !signal.aborted;
  return runJumiaWebStockRecoveryStep({
    selected,
    signal,
    ports: {
      read_native_issued_stock_work_hint,
      readOriginalObservation,
      observeFresh: (scope, signal) =>
        observeJumiaOperationalAuthority({
          selected: { scope, isCurrent },
          store: observationStore,
          loadCredential: loadObservationCredential,
          signal,
        }),
      sendIssued: (input, signal) =>
        canHandOff(input.selected.scope, signal)
          ? sendIssued(input, signal)
          : Promise.resolve(null),
      reconcileAccepted: (input, signal) =>
        canHandOff(input.selected.scope, signal)
          ? reconcileAccepted(input, signal)
          : Promise.resolve('held'),
    },
  });
}

import 'server-only';

import { isDeepStrictEqual } from 'node:util';
import type { AcquireCreateSession } from './jumia-create-commit-store';
import { makeJumiaCreateDispatcher } from './jumia-create-dispatcher';
import { makeJumiaCreateObserver } from './jumia-create-observer';
import type { JumiaCreatePreparationSelection } from './jumia-create-prepare';
import { isJumiaCreatePreparationId } from './jumia-create-prepare-frames';
import { withinJumiaCreateDeadline } from './jumia-create-product-transport-deadline';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import { parseJumiaPreflightObservationTicket } from './jumia-preflight-observation-ticket';
import { compareJumiaPreflightUtcExpiry } from './jumia-preflight-utc-expiry';

type Mode = 'accepted-proof' | 'page';
type Scope = JumiaCreatePreparationSelection['scope'];
type SelfAuthorization = Readonly<{ connectionMethod: 'self_authorization' }>;
type DispatchCredential = Parameters<typeof makeJumiaCreateDispatcher>[1];
type ObservationCredential = Parameters<typeof makeJumiaCreateObserver>[1];
type VerifiedPreflight = SelfAuthorization &
  Readonly<{
    ticket: unknown;
    proofId: string;
    duplicateCheckStatus: 'not_found';
    selection: JumiaCreatePreparationSelection;
  }>;
type AuthorizedAttempt = SelfAuthorization &
  Readonly<{
    scope: Scope;
    batchId: string;
    attemptId: string;
    feedId: string;
    leaseDeadline: number;
  }>;

export type JumiaPublishingPorts = Readonly<{
  /** Pre-bound protected coordinator with its own scheduler authentication,
   * bounded budget and exact sender. No production importer is installed. */
  protectedPreflight(
    input: Readonly<{ environment: 'staging'; mode: Mode; signal: AbortSignal }>
  ): Promise<{ kind: string }>;
  /** Private durable read only. Return null unless all accepted items have
   * completed the verified duplicate gate, no attempt exists and canonical
   * R1 inputs come from this exact verified batch, epoch and recorded proof.
   * R4 independently rechecks the binding and live authority in SQL. */
  loadVerifiedPreflight(signal: AbortSignal): Promise<VerifiedPreflight | null>;
  /** Protected original receipt under an active read lease, never a browser
   * nomination, cached history entry or inferred feed for an unknown POST. */
  loadAuthorizedAttempt(signal: AbortSignal): Promise<AuthorizedAttempt | null>;
  acquireR4: AcquireCreateSession;
  dispatchCredential(
    ...args: Parameters<DispatchCredential>
  ): Promise<
    | (SelfAuthorization & NonNullable<Awaited<ReturnType<DispatchCredential>>>)
    | null
  >;
  observationCredential(
    ...args: Parameters<ObservationCredential>
  ): Promise<
    | (SelfAuthorization &
        NonNullable<Awaited<ReturnType<ObservationCredential>>>)
    | null
  >;
}>;

const STEP_MS = 30_000;

function verifiedProofExpiry(
  snapshot: VerifiedPreflight,
  now: number
): number | null {
  const { selection, proofId, connectionMethod, duplicateCheckStatus } =
    snapshot;
  const ticket = parseJumiaPreflightObservationTicket(snapshot.ticket);
  if (
    ticket?.kind !== 'accepted-proof' ||
    ticket.scope.environment !== 'staging' ||
    connectionMethod !== 'self_authorization' ||
    duplicateCheckStatus !== 'not_found' ||
    proofId !== selection.proofId ||
    !isJumiaCreatePreparationId(proofId) ||
    compareJumiaPreflightUtcExpiry(
      ticket.openedAt,
      new Date(Math.floor(now)).toISOString()
    ) > 0 ||
    Date.parse(ticket.expiresAt) <= now
  )
    return null;
  const {
    origin: _origin,
    batchId,
    epochId,
    requestFingerprint,
    sourceDigest,
    ...destination
  } = ticket.scope;
  if (
    batchId !== selection.batchId ||
    epochId !== selection.epochId ||
    requestFingerprint !== selection.requestFingerprint ||
    sourceDigest !== selection.sourceDigest ||
    !isDeepStrictEqual(selection.scope, {
      ...destination,
      grantRevision: ticket.grantRevision,
      localCurrency: 'NGN',
    })
  )
    return null;
  return Date.parse(ticket.expiresAt);
}

/** Unmounted staging-only steps. A protected tick may select a different
 * batch and even an applied page may represent a collision. Only durable
 * verified work can bridge steps. No run loop, provider retry or live ports. */
export function createJumiaPublishingRuntime(ports?: JumiaPublishingPorts) {
  async function step<T extends string>(
    signal: AbortSignal,
    run: (
      ports: JumiaPublishingPorts,
      bounded: AbortSignal,
      now: () => number
    ) => Promise<T>
  ) {
    if (!ports) return 'disabled' as const;
    const now = createJumiaDeadlineClock();
    return (
      (await withinJumiaCreateDeadline(
        signal,
        now() + STEP_MS,
        now,
        (bounded) => run(ports, bounded, now)
      )) ?? 'held'
    );
  }

  return {
    preflight(mode: Mode, signal: AbortSignal) {
      return step(signal, async (infra, bounded) => {
        if (mode !== 'accepted-proof' && mode !== 'page') return 'held';
        const { kind } = await infra.protectedPreflight({
          environment: 'staging',
          mode,
          signal: bounded,
        });
        if (mode === 'accepted-proof' && kind === 'stamped') return 'stamped';
        if (mode === 'page' && kind === 'applied') return 'applied';
        return kind === 'disabled' ? 'disabled' : 'held';
      });
    },

    /** Recorded means a feed receipt was stored, never that products exist.
     * A hold can include committed unknown attempts or earlier sends. */
    publish(signal: AbortSignal) {
      return step(signal, async (infra, bounded, now) => {
        const snapshot = structuredClone(
          await infra.loadVerifiedPreflight(bounded)
        );
        if (!snapshot || bounded.aborted) return 'held';
        const expiry = verifiedProofExpiry(snapshot, now());
        if (!expiry) return 'held';
        const dispatch = makeJumiaCreateDispatcher(
          infra.acquireR4,
          async (target, inner) => {
            // SQL may shorten the proof for token expiry, never lengthen it.
            if (target.expiresAt > expiry || now() >= expiry) return null;
            const credential = await infra.dispatchCredential(target, inner);
            return credential?.connectionMethod === 'self_authorization' &&
              now() < expiry
              ? credential
              : null;
          }
        );
        return dispatch(snapshot.selection, bounded);
      });
    },

    /** One bounded R4 observation. Finished stops the generation, including
     * rejected/unresolved items; it is not a blanket success verdict. */
    reconcile(signal: AbortSignal) {
      return step(signal, async (infra, bounded, now) => {
        const target = structuredClone(
          await infra.loadAuthorizedAttempt(bounded)
        );
        if (
          !target ||
          bounded.aborted ||
          target.connectionMethod !== 'self_authorization' ||
          target.scope.environment !== 'staging' ||
          target.scope.countryCode !== 'NG' ||
          target.scope.localCurrency !== 'NGN' ||
          ![
            target.scope.merchantId,
            target.batchId,
            target.attemptId,
            target.feedId,
          ].every(isJumiaCreatePreparationId) ||
          !Number.isSafeInteger(target.leaseDeadline) ||
          target.leaseDeadline <= now()
        )
          return 'held';
        const observe = makeJumiaCreateObserver(
          infra.acquireR4,
          async (scope, inner) => {
            const credential = await infra.observationCredential(scope, inner);
            return credential?.connectionMethod === 'self_authorization'
              ? credential
              : null;
          }
        );
        const result = await observe(target.attemptId, bounded, {
          merchantId: target.scope.merchantId,
          scope: target.scope,
          batchId: target.batchId,
          feedId: target.feedId,
          leaseDeadline: target.leaseDeadline,
        });
        return now() < target.leaseDeadline ? result : 'held';
      });
    },
  };
}

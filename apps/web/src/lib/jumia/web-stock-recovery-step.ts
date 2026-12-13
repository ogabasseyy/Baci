import 'server-only';
import { z } from 'zod';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import type { observeJumiaOperationalAuthority } from './web-operational-observation-store';
import {
  type JumiaStockLifecycleSelection,
  jumiaStockLifecycleShapes as shapes,
} from './web-stock-issued-work';
import type { createJumiaWebStockLifecycle } from './web-stock-lifecycle';

type Scope = JumiaStockLifecycleSelection['scope'];
type Marketplace = JumiaStockLifecycleSelection['marketplace'];
type Status = 'held' | 'accepted' | 'settled';
type Ports = Readonly<{
  /** One exact advisory read. A result is available only after COMMIT. */
  read_native_issued_stock_work_hint: (
    request: Readonly<{ p_scope: Scope; p_mapping: string }>,
    signal: AbortSignal
  ) => Promise<unknown>;
  /** Return only this scope's exact stored seal, after the read closes. */
  readOriginalObservation: (
    request: Readonly<{ scope: Scope; observationId: string }>,
    signal: AbortSignal
  ) => Promise<unknown>;
  /** Perform a new committed operational observation, never return a cache. */
  observeFresh: (
    scope: Scope,
    signal: AbortSignal
  ) => ReturnType<typeof observeJumiaOperationalAuthority>;
}> &
  Pick<
    ReturnType<typeof createJumiaWebStockLifecycle>,
    'sendIssued' | 'reconcileAccepted'
  >;

const selection = shapes.sealed.shape.selected;
const { mappingId, sellerSku, marketplace } = selection.shape;
const { batchId, attemptId, feedId, observationId } = shapes.accepted.shape;
const hint = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('reuse_new'),
    batchId,
    observationId,
    proofId: shapes.issued.shape.proofId,
    proofExpiresAt: shapes.issued.shape.proofExpiresAt,
  }),
  z.strictObject({
    kind: z.literal('reconcile'),
    batchId,
    attemptId,
    feedId,
    observationId,
    mappingId,
    sellerSku,
    marketplace,
    expectedPreviousLeaseId: shapes.uuid.optional(),
  }),
]);
const committedHint = z.strictObject({
  status: z.literal('committed'),
  value: hint.nullable(),
});

// Only bounded own JSON data enters a strict schema: no getters, inherited
// values, hidden keys, or undefined (including an explicit optional lease).
function snapshotData(value: unknown, levels = 3): unknown {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  )
    return value;
  if (levels === 0 || typeof value !== 'object') return undefined;

  const prototype: unknown = Object.getPrototypeOf(value);
  const keys = Reflect.ownKeys(value);
  if (Array.isArray(value)) {
    // The only allowed array is the single-country stock observation.
    if (
      prototype !== Array.prototype ||
      keys.length !== 2 ||
      Object.getOwnPropertyDescriptor(value, 'length')?.value !== 1
    )
      return undefined;
    const member = Object.getOwnPropertyDescriptor(value, '0');
    return member?.enumerable && typeof member.value === 'string'
      ? [member.value]
      : undefined;
  }
  if ((prototype !== Object.prototype && prototype !== null) || keys.length > 9)
    return undefined;
  const entries: [string, unknown][] = [];
  for (const key of keys) {
    if (typeof key !== 'string' || key === '__proto__') return undefined;
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field?.enumerable || !Object.hasOwn(field, 'value')) return undefined;
    const child = snapshotData(field.value, levels - 1);
    if (child === undefined) return undefined;
    entries.push([key, child]);
  }
  return Object.fromEntries(entries);
}

function sameMarketplace(left: Marketplace, right: Marketplace): boolean {
  return (
    left.marketplaceKey === right.marketplaceKey &&
    left.countryCode === right.countryCode
  );
}

/** One dormant tick for a trusted server-nominated target. The hint only
 * navigates to retained work. The existing lifecycle still revalidates and
 * atomically admits dispatch or authorizes an exact feed reconciliation. */
export async function runJumiaWebStockRecoveryStep({
  selected: input,
  ports,
  signal,
}: Readonly<{
  selected: JumiaStockLifecycleSelection;
  ports: Ports;
  signal: AbortSignal;
}>): Promise<Status> {
  if (signal.aborted) return 'held';
  const now = createJumiaDeadlineClock();
  const interrupted = Promise.withResolvers<'held'>();
  const onAbort = () => interrupted.resolve('held');
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    const parsed = selection.safeParse(snapshotData(input));
    if (!parsed.success) return 'held';
    const selected = Object.freeze(parsed.data);
    const scope = Object.freeze(selected.scope);
    Object.freeze(selected.marketplace);
    if (
      scope.connectionType === 'self_authorization' &&
      !sameMarketplace(scope, selected.marketplace)
    )
      return 'held';

    function liveSeal(value: unknown) {
      if (signal.aborted) return null;
      const sealed = shapes.sealed.safeParse({
        selected,
        observation: snapshotData(value),
      });
      if (!sealed.success || signal.aborted) return null;
      const { observation } = sealed.data;
      const at = now();
      return observation.observedAt <= at && at < observation.expiresAt
        ? observation
        : null;
    }

    const step = async (): Promise<Status> => {
      if (signal.aborted) return 'held';
      const reply = await ports.read_native_issued_stock_work_hint(
        Object.freeze({ p_scope: scope, p_mapping: selected.mappingId }),
        signal
      );
      if (signal.aborted) return 'held';
      const parsedHint = committedHint.safeParse(snapshotData(reply));
      if (!parsedHint.success || !parsedHint.data.value) return 'held';
      const retained = parsedHint.data.value;
      if (retained.kind === 'reuse_new') {
        const { batchId, proofId, proofExpiresAt, observationId } = retained;
        if (now() >= proofExpiresAt || signal.aborted) return 'held';
        const original = await ports.readOriginalObservation(
          Object.freeze({ scope, observationId }),
          signal
        );
        const observation = liveSeal(original);
        if (
          !observation ||
          observation.leaseId !== observationId ||
          proofExpiresAt > observation.expiresAt ||
          now() >= proofExpiresAt ||
          signal.aborted
        )
          return 'held';
        const result = await ports.sendIssued(
          {
            selected,
            observation,
            issued: { status: 'issued', batchId, proofId, proofExpiresAt },
          },
          signal
        );
        // The sender may acknowledge an already admitted POST after its proof
        // expires. Do not send again or reconcile from an uncertain reply.
        if (signal.aborted) return 'held';
        const accepted = shapes.accepted.safeParse(snapshotData(result));
        return accepted.success &&
          accepted.data.batchId === batchId &&
          accepted.data.observationId === observationId
          ? 'accepted'
          : 'held';
      }

      if (
        retained.mappingId !== selected.mappingId ||
        retained.sellerSku !== selected.sellerSku ||
        !sameMarketplace(retained.marketplace, selected.marketplace) ||
        signal.aborted
      )
        return 'held';
      const hintedAt = Math.floor(now());
      if (!Number.isSafeInteger(hintedAt)) return 'held';
      const fresh = await ports.observeFresh(scope, signal);
      const observation = liveSeal(fresh);
      const { batchId, attemptId, feedId, observationId } = retained;
      if (
        !observation ||
        observation.leaseId === observationId ||
        observation.observedAt <= hintedAt ||
        signal.aborted
      )
        return 'held';
      const reconciled = await ports.reconcileAccepted(
        {
          selected,
          observation,
          accepted: {
            status: 'accepted',
            batchId,
            attemptId,
            feedId,
            observationId,
          },
          previousLeaseId: retained.expectedPreviousLeaseId ?? null,
        },
        signal
      );
      return !signal.aborted &&
        now() < observation.expiresAt &&
        reconciled === 'settled'
        ? 'settled'
        : 'held';
    };

    const result = await Promise.race([step(), interrupted.promise]);
    return signal.aborted ? 'held' : result;
  } catch {
    // No replay, readback, replacement issuance, or surfaced adapter error.
    return 'held';
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

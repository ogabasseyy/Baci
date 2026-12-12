import 'server-only';
import { z } from 'zod';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import {
  type JumiaOperationalShopCredential,
  type JumiaOperationalShopScope,
  readJumiaOperationalShops,
} from './web-operational-shops-transport';
import { isJumiaOrderUuid } from './web-order-sync-selection';

type Evidence = NonNullable<
  Awaited<ReturnType<typeof readJumiaOperationalShops>>
>;
type Permit = Readonly<{
  leaseId: string;
  expiresAt: number;
  scope: JumiaOperationalShopScope;
}>;
type ObservationStore = Readonly<{
  // These are the exact two private SQL primitives. An adapter may return
  // the strict envelope only after its transaction actually committed.
  open_observation: (
    scope: JumiaOperationalShopScope,
    signal: AbortSignal
  ) => Promise<unknown>;
  record_observation: (
    evidence: Evidence,
    signal: AbortSignal
  ) => Promise<unknown>;
}>;

const openReceipt = z.strictObject({
  status: z.literal('committed'),
  value: z.strictObject({
    leaseId: z.custom<string>(
      (id) =>
        isJumiaOrderUuid(id) &&
        id !== '00000000-0000-0000-0000-000000000000' &&
        id !== 'ffffffff-ffff-ffff-ffff-ffffffffffff'
    ),
    expiresAt: z.int().positive(),
  }),
});
const sealReceipt = z.strictObject({
  status: z.literal('committed'),
  value: z.literal(true),
});
const MAX_OBSERVATION_MS = 15_000;

/** Exact authority handoff, not a route or issuer of stock routing
 * permission. The scheduler supplies independently selected server scope;
 * each store method closes its DB transaction before returning. */
export async function observeJumiaOperationalAuthority({
  selected,
  store,
  loadCredential,
  signal,
}: Readonly<{
  selected: {
    scope: JumiaOperationalShopScope;
    isCurrent: (scope: JumiaOperationalShopScope) => boolean;
  };
  store: ObservationStore;
  loadCredential: (
    permit: Permit,
    signal: AbortSignal
  ) => Promise<JumiaOperationalShopCredential | null>;
  signal: AbortSignal;
}>): Promise<Evidence | null> {
  const now = createJumiaDeadlineClock();
  const scope = Object.freeze({ ...selected.scope });
  const timeout = new AbortController();
  const observationSignal = AbortSignal.any([signal, timeout.signal]);
  const interrupted = Promise.withResolvers<null>();
  const onAbort = () => interrupted.resolve(null);
  let deadline = now() + MAX_OBSERVATION_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const armDeadline = () => {
    clearTimeout(timer);
    const remaining = deadline - now();
    if (!(remaining > 0)) timeout.abort();
    else timer = setTimeout(() => timeout.abort(), Math.ceil(remaining));
  };
  const deadlineOpen = () => !observationSignal.aborted && now() < deadline;
  const selectedIsCurrent = () =>
    deadlineOpen() && selected.isCurrent(scope) === true && deadlineOpen();

  async function run(): Promise<Evidence | null> {
    if (!selectedIsCurrent()) return null;
    const issued = openReceipt.safeParse(
      await store.open_observation(scope, observationSignal)
    );
    if (!issued.success || !selectedIsCurrent()) return null;
    const permit = Object.freeze({ ...issued.data.value, scope });
    const remaining = permit.expiresAt - now();
    if (!(remaining > 0 && remaining <= MAX_OBSERVATION_MS)) return null;
    deadline = Math.min(deadline, permit.expiresAt);
    armDeadline();
    if (!selectedIsCurrent()) return null;
    const credential = await loadCredential(permit, observationSignal);
    if (!credential || !selectedIsCurrent()) return null;
    const evidence = await readJumiaOperationalShops({
      permission: {
        ...permit,
        purpose: 'operational-shops',
        isCurrent: selectedIsCurrent,
      },
      credential,
      signal: observationSignal,
    });
    if (!evidence || !selectedIsCurrent()) return null;
    deadline = Math.min(deadline, evidence.expiresAt);
    armDeadline();
    if (!selectedIsCurrent()) return null;
    const sealed = sealReceipt.safeParse(
      await store.record_observation(evidence, observationSignal)
    );
    return sealed.success && selectedIsCurrent() ? evidence : null;
  }

  observationSignal.addEventListener('abort', onAbort, { once: true });
  try {
    if (observationSignal.aborted) return null;
    armDeadline();
    // A driver may ignore the signal. Release the caller anyway and fence
    // late continuations before they can load credentials, send, or seal.
    const evidence = await Promise.race([run(), interrupted.promise]);
    return evidence && selectedIsCurrent() ? evidence : null;
  } catch {
    // A missing commit acknowledgement is not authority. Do not retry,
    // recover via a legacy source, or expose a raw driver/provider error.
    return null;
  } finally {
    clearTimeout(timer);
    observationSignal.removeEventListener('abort', onAbort);
    timeout.abort();
  }
}

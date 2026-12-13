import 'server-only';
import { randomUUID } from 'node:crypto';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import { prepareJumiaWebOrderExpoAcceptance } from './web-order-expo-acceptance';
import { readJumiaExpoAck } from './web-order-expo-ack';
import { readJumiaExpoReceipts } from './web-order-expo-receipts';

type Work = Parameters<typeof prepareJumiaWebOrderExpoAcceptance>[0];
type Scope = Pick<Work['claim'], 'leaseId' | 'jumiaOrderId' | 'canonicalId'>;
type Attempt = Scope & Pick<Work['claim'], 'attemptId' | 'expiresAt'>;
type Frame = NonNullable<
  ReturnType<typeof prepareJumiaWebOrderExpoAcceptance>
>['frame'];
type Snapshot = Frame & Readonly<{ nonce: string }>;
type TicketIds = readonly (string | null)[];
type Pending = Scope &
  Readonly<{ nonce: string; ticketIds: TicketIds; expiresAt: number }>;
type ExpoRequest =
  | (Snapshot & Readonly<{ ticketIds: TicketIds }>)
  | (Omit<Pending, 'expiresAt'> &
      Readonly<{ outcomes: readonly ('ok' | 'DeviceNotRegistered')[] }>)
  | Scope
  | Snapshot
  | (Snapshot & Readonly<{ rejectedRegistrationIds: readonly string[] }>);
export type ExecuteJumiaExpoSql = (
  op: 'order_expo_terminal',
  args: Readonly<{
    action: 'read' | 'bind' | 'settle' | 'tickets' | 'pending' | 'confirm';
    request: ExpoRequest;
  }>,
  signal: AbortSignal
) => Promise<unknown>;

/** Source-only adapter. A second bind never releases the same send permit,
 * including after a lost commit response. Only a complete receipt set
 * or a complete rejection can finish an attempt. A later invocation may
 * look up the same tickets, never replay the original POST. */
export function createJumiaWebOrderExpoSettlement(
  execute: ExecuteJumiaExpoSql,
  loadWork: (scope: Attempt, signal: AbortSignal) => Promise<Work | null>,
  requireCurrent?: () => void
) {
  const status = 'no-reachable-devices' as const;
  async function token(signal: AbortSignal) {
    if (signal.aborted) throw Error('Cancelled');
    requireCurrent?.();
    const { getExpoAccessToken } = await import('@/env');
    if (signal.aborted) throw Error('Cancelled');
    requireCurrent?.();
    const value = getExpoAccessToken();
    if (value && (value.trim() !== value || !/^[\w.~+/-]+=*$/.test(value)))
      throw Error('Invalid Expo configuration');
    return value || undefined;
  }
  async function reconcile(
    pending: Pending,
    signal: AbortSignal,
    now: () => number,
    accessToken?: string
  ) {
    const { expiresAt, nonce, ticketIds, leaseId, canonicalId, jumiaOrderId } =
      pending;
    const remaining = expiresAt - now();
    if (signal.aborted || remaining <= 0 || remaining > 300_000) return false;
    const bounded = AbortSignal.any([
      signal,
      AbortSignal.timeout(Math.ceil(remaining)),
    ]);
    requireCurrent?.();
    const outcomes = await readJumiaExpoReceipts(
      ticketIds,
      bounded,
      accessToken
    );
    if (!outcomes || bounded.aborted || now() >= expiresAt) return false;
    requireCurrent?.();
    const args = {
      action: 'confirm' as const,
      request: {
        leaseId,
        canonicalId,
        jumiaOrderId,
        nonce,
        ticketIds,
        outcomes,
      },
    };
    const ack = readJumiaExpoAck(
      await execute('order_expo_terminal', args, bounded),
      args
    );
    if (!ack || bounded.aborted || now() >= expiresAt) return false;
    return ack.status === 'delivered' ? true : status;
  }
  return {
    async read(scope: Scope, signal: AbortSignal) {
      const now = createJumiaDeadlineClock();
      const raw = await execute(
        'order_expo_terminal',
        { action: 'read', request: scope },
        signal
      );
      if (raw !== null)
        return readJumiaExpoAck(raw, { action: 'read', request: scope })
          ? status
          : false;
      if (signal.aborted) return false;
      requireCurrent?.();
      const args = { action: 'pending' as const, request: scope };
      const pending = readJumiaExpoAck(
        await execute('order_expo_terminal', args, signal),
        args
      );
      if (
        !pending ||
        !('ticketIds' in pending) ||
        pending.expiresAt <= now() ||
        pending.expiresAt - now() > 300_000
      )
        return false;
      return reconcile(pending, signal, now, await token(signal));
    },
    async sendClaimed(scope: Attempt, signal: AbortSignal) {
      const work = await loadWork(scope, signal);
      const prepared = work && prepareJumiaWebOrderExpoAcceptance(work, signal);
      if (!prepared) return false;
      const { claim } = prepared.frame;
      if (
        claim.attemptId !== scope.attemptId ||
        claim.leaseId !== scope.leaseId ||
        claim.jumiaOrderId !== scope.jumiaOrderId ||
        claim.canonicalId !== scope.canonicalId ||
        claim.expiresAt !== scope.expiresAt
      )
        return false;
      const now = createJumiaDeadlineClock();
      const accessToken = await token(signal);
      if (signal.aborted || now() >= claim.expiresAt) return false;
      const snapshot = Object.freeze({
        ...prepared.frame,
        nonce: randomUUID(),
      });
      const call = async (
        action: 'bind' | 'settle' | 'tickets',
        request: ExpoRequest
      ) => {
        const args = { action, request };
        const result = await execute('order_expo_terminal', args, signal);
        return readJumiaExpoAck(result, args) !== null;
      };
      if (!(await call('bind', snapshot)) || signal.aborted) return false;
      requireCurrent?.();
      const proof = await prepared.sendOnce(signal, accessToken);
      if (signal.aborted || proof.kind === 'held' || now() >= claim.expiresAt)
        return false;
      requireCurrent?.();
      if (proof.kind !== 'expo-no-reachable-devices') {
        const accepted = new Map(
          proof.tickets.map((t) => [t.registrationId, t.ticketId])
        );
        const ticketIds = Object.freeze(
          snapshot.recipients.map(({ id }) => accepted.get(id) ?? null)
        );
        if (!(await call('tickets', { ...snapshot, ticketIds }))) return false;
        return reconcile(
          { ...scope, nonce: snapshot.nonce, ticketIds },
          signal,
          now,
          accessToken
        );
      }
      const result = await call('settle', {
        ...snapshot,
        rejectedRegistrationIds: proof.rejectedRegistrationIds,
      });
      return !signal.aborted && result ? status : false;
    },
  };
}

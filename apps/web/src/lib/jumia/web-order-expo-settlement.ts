import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { prepareJumiaWebOrderExpoAcceptance } from './web-order-expo-acceptance';

type Work = Parameters<typeof prepareJumiaWebOrderExpoAcceptance>[0];
type Scope = Pick<Work['claim'], 'leaseId' | 'jumiaOrderId' | 'canonicalId'>;
type Attempt = Scope & Pick<Work['claim'], 'attemptId' | 'expiresAt'>;
type Frame = NonNullable<
  ReturnType<typeof prepareJumiaWebOrderExpoAcceptance>
>['frame'];
type Snapshot = Frame & Readonly<{ nonce: string }>;
type ExpoRequest =
  | Scope
  | Snapshot
  | (Snapshot & Readonly<{ rejectedRegistrationIds: readonly string[] }>);
export type ExecuteJumiaExpoSql = (
  op: 'order_expo_terminal',
  args: Readonly<{ action: 'read' | 'bind' | 'settle'; request: ExpoRequest }>,
  signal: AbortSignal
) => Promise<unknown>;

/** Source-only adapter. A second bind never releases the same send permit,
 * including after a lost commit response. Only negative tickets are settled
 * here; neither acceptance nor rejection is converted into delivery. */
export function createJumiaWebOrderExpoSettlement(
  execute: ExecuteJumiaExpoSql,
  loadWork: (scope: Attempt, signal: AbortSignal) => Promise<Work | null>,
  requireCurrent?: () => void
) {
  const status = 'no-reachable-devices' as const;
  return {
    async read(scope: Scope, signal: AbortSignal) {
      const raw = await execute(
        'order_expo_terminal',
        { action: 'read', request: scope },
        signal
      );
      return z
        .strictObject({
          status: z.literal(status),
          leaseId: z.literal(scope.leaseId),
          canonicalId: z.literal(scope.canonicalId),
          jumiaOrderId: z.literal(scope.jumiaOrderId),
        })
        .safeParse(raw).success;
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
      const snapshot = Object.freeze({
        ...prepared.frame,
        nonce: randomUUID(),
      });
      const call = (action: 'bind' | 'settle', request: ExpoRequest) =>
        execute('order_expo_terminal', { action, request }, signal);
      const ack = (value: unknown, kind: string) =>
        z
          .strictObject({
            status: z.literal(kind),
            nonce: z.literal(snapshot.nonce),
          })
          .safeParse(value).success;
      if (!ack(await call('bind', snapshot), 'bound') || signal.aborted)
        return false;
      requireCurrent?.();
      const proof = await prepared.sendOnce(signal);
      if (signal.aborted || proof.kind !== 'expo-no-reachable-devices')
        return false;
      requireCurrent?.();
      const result = await call('settle', {
        ...snapshot,
        rejectedRegistrationIds: proof.rejectedRegistrationIds,
      });
      return !signal.aborted && ack(result, status) ? status : false;
    },
  };
}

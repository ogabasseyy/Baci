import 'server-only';
import { randomUUID } from 'node:crypto';
import { prepareJumiaWebOrderExpoAcceptance } from './web-order-expo-acceptance';
import { readJumiaExpoAck } from './web-order-expo-ack';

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
      return readJumiaExpoAck(raw, { action: 'read', request: scope }) !== null;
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
      // Read trusted server configuration only for a valid attempt, before
      // binding its one send permit. Never put the credential on the frame.
      if (signal.aborted) return false;
      requireCurrent?.();
      let accessToken: string | undefined;
      try {
        const { getExpoAccessToken } = await import('@/env');
        if (signal.aborted) return false;
        requireCurrent?.();
        accessToken = getExpoAccessToken();
        if (
          accessToken &&
          (accessToken.trim() !== accessToken ||
            !/^[\w.~+/-]+=*$/.test(accessToken))
        )
          return false;
      } catch {
        return false;
      }
      const snapshot = Object.freeze({
        ...prepared.frame,
        nonce: randomUUID(),
      });
      const call = async (action: 'bind' | 'settle', request: ExpoRequest) => {
        const args = { action, request };
        const result = await execute('order_expo_terminal', args, signal);
        return readJumiaExpoAck(result, args) !== null;
      };
      if (!(await call('bind', snapshot)) || signal.aborted) return false;
      requireCurrent?.();
      const proof = await prepared.sendOnce(signal, accessToken);
      if (signal.aborted || proof.kind !== 'expo-no-reachable-devices')
        return false;
      requireCurrent?.();
      const result = await call('settle', {
        ...snapshot,
        rejectedRegistrationIds: proof.rejectedRegistrationIds,
      });
      return !signal.aborted && result ? status : false;
    },
  };
}

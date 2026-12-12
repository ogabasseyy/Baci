import { DurableObject } from 'cloudflare:workers';
import {
  type ClaimAction,
  type ClaimState,
  changeClaim,
} from './admission-claim-state';

export interface SlotLease {
  leaseId: string;
  roomId: string;
  grantedCount: number;
  leaseExpiresAtMs: number;
}
interface RoomLease extends SlotLease {
  pending: number;
  committed: number;
  fenced: boolean;
}

export class RoomSlotDO extends DurableObject {
  change(token: string, action: ClaimAction, grant?: SlotLease) {
    return this.ctx.storage.transaction(async (tx) => {
      const claim = await tx.get<{
        state: ClaimState;
        leaseId?: string;
        settledLease?: string;
      }>(token);
      if (action === 'release' && !claim) {
        await tx.put(token, { state: 'released' });
        return 'released' as const;
      }
      const state = changeClaim(claim?.state, action);
      if (claim?.state === state)
        return claim.settledLease && action === 'commit'
          ? { settledLease: claim.settledLease }
          : state;
      const leaseId =
        claim?.leaseId ?? grant?.leaseId ?? (await tx.get<string>('active'));
      if (!leaseId) return 'needs-lease' as const;
      const key = `lease:${leaseId}`;
      let lease = await tx.get<RoomLease>(key);
      if (!lease && grant && grant.leaseId === leaseId) {
        lease = { ...grant, fenced: false, pending: 0, committed: 0 };
      }
      if (!lease) throw new Error('Missing durable room lease');
      if (state === 'pending') {
        if (
          lease.fenced ||
          lease.leaseExpiresAtMs <= Date.now() ||
          lease.pending + lease.committed >= lease.grantedCount
        )
          return 'needs-lease' as const;
        await tx.put('active', leaseId);
        lease.pending++;
      } else {
        lease.pending--;
        if (state === 'committed') lease.committed++;
      }
      await tx.put(key, lease);
      if (action === 'commit' && lease.committed === lease.grantedCount) {
        await tx.put(token, { state, leaseId, settledLease: leaseId });
        return { settledLease: leaseId };
      }
      await tx.put(token, { state, leaseId });
      return state;
    });
  }

  fence(grant: SlotLease) {
    return this.ctx.storage.transaction(async (tx) => {
      const key = `lease:${grant.leaseId}`;
      const lease = (await tx.get<RoomLease>(key)) ?? {
        ...grant,
        pending: 0,
        committed: 0,
        fenced: false,
      };
      await tx.put(key, { ...lease, fenced: true });
      return { pending: lease.pending, committed: lease.committed };
    });
  }
}

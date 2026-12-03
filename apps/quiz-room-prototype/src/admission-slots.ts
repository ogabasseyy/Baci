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

interface AllocatorState {
  maximum: number;
  available: number;
  cursor?: string;
}
export class SlotAllocatorDO extends DurableObject<{
  ROOM_SLOT: DurableObjectNamespace<RoomSlotDO>;
}> {
  private tail: Promise<unknown> = Promise.resolve();
  // Fully spent batches never return credit. Drop them from the reclamation scan.
  settle(leaseId: string) {
    const job = this.tail.then(() =>
      this.ctx.storage.delete(`grant:${leaseId}`)
    );
    this.tail = job.catch(() => undefined);
    return job;
  }
  grant(eventId: string, roomId: string, maximum: number) {
    const job = this.tail.then(() => this.allocate(eventId, roomId, maximum));
    this.tail = job.catch(() => undefined);
    return job;
  }
  private async allocate(eventId: string, roomId: string, maximum: number) {
    const store = this.ctx.storage;
    const state = (await store.get<AllocatorState>('state')) ?? {
      maximum,
      available: maximum,
    };
    if (state.maximum !== maximum) throw new Error('Admission limit changed');
    if (!state.available) {
      const grants = await store.list<SlotLease>({
        prefix: 'grant:',
        startAfter: state.cursor,
        limit: 16,
      });
      for (const [key, lease] of grants) {
        const room = this.env.ROOM_SLOT.getByName(
          JSON.stringify([eventId, lease.roomId])
        );
        // Persist the room fence before crediting unused slots, even for an undelivered grant.
        const usage = await room.fence(lease);
        const used = usage.pending + usage.committed;
        state.available += lease.grantedCount - used;
        state.cursor = key;
        await store.transaction(async (tx) => {
          if (usage.pending)
            await tx.put(key, { ...lease, grantedCount: used });
          else await tx.delete(key);
          await tx.put('state', state);
        });
        if (state.available) break;
      }
      if (!state.available) {
        if (grants.size === 16) return 'retry' as const;
        delete state.cursor;
        await store.put('state', state);
        // A grant before the saved cursor may still release pending slots.
        // Only an empty journal proves every allocated slot is irrevocably spent.
        const outstanding = await store.list<SlotLease>({
          prefix: 'grant:',
          limit: 1,
        });
        return outstanding.size ? ('retry' as const) : null;
      }
    }
    const count = Math.min(32, state.available);
    const lease: SlotLease = {
      leaseId: crypto.randomUUID(),
      roomId,
      grantedCount: count,
      leaseExpiresAtMs: Date.now() + 60_000,
    };
    state.available -= count;
    await store.transaction(async (tx) => {
      await tx.put(`grant:${lease.leaseId}`, lease);
      await tx.put('state', state);
    });
    return lease;
  }
}

import { DurableObject } from 'cloudflare:workers';

import {
  type ClaimAction,
  type ClaimState,
  changeClaim,
} from './admission-claim-state';

class LimitedClaimDO extends DurableObject {
  change(token: string, action: ClaimAction, cap: number) {
    return this.ctx.storage.transaction(async (tx) => {
      const previous = await tx.get<ClaimState>(token);
      const count = (await tx.get<number>('count')) ?? 0;
      if (!previous && action === 'reserve' && count >= cap)
        return 'full' as const;
      const next = changeClaim(previous, action);
      if (!previous && next === 'pending') await tx.put('count', count + 1);
      if (previous === 'pending' && next === 'released')
        await tx.put('count', count - 1);
      await tx.put(token, next);
      return next;
    });
  }
}
export class DeviceCapDO extends LimitedClaimDO {}
export class EmailAdmissionDO extends LimitedClaimDO {}

export class AppCheckJtiDO extends DurableObject {
  consume(token: string, expiresAtMs: number) {
    if (expiresAtMs <= Date.now()) return Promise.resolve(false);
    return this.ctx.storage.transaction(async (tx) => {
      const owner = await tx.get<string>('owner');
      if (owner) return owner === token;
      await tx.put('owner', token);
      await tx.setAlarm(expiresAtMs);
      return true;
    });
  }
  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

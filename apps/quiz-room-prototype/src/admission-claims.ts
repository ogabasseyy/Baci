import { DurableObject } from 'cloudflare:workers';

import {
  type ClaimAction,
  type ClaimState,
  changeClaim,
} from './admission-claim-state';

export class LimitedClaimDO extends DurableObject {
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

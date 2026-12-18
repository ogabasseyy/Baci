import { describe, expect, it } from 'vitest';
import { eventPipelinePiggyvestCredentialPaths } from './event-pipeline-piggyvest-credential-paths';

describe('eventPipelinePiggyvestCredentialPaths', () => {
  it('pins the five reviewed chains plus the invoice confirmation chains', () => {
    expect(eventPipelinePiggyvestCredentialPaths).toHaveLength(24);
    for (const chain of eventPipelinePiggyvestCredentialPaths) {
      expect(chain[chain.length - 1]).toBe('apps/web/src/env.ts');
    }
  });

  it('keeps direct env edges on HMAC/API routes and the CRON_SECRET invoice cron and the staff invoice-account route only', () => {
    const direct = eventPipelinePiggyvestCredentialPaths.filter(
      (chain) => chain.length === 2
    );
    expect(direct.map(([route]) => route).sort()).toEqual([
      'apps/web/src/app/api/cron/piggyvest-invoice-confirm/route.ts',
      'apps/web/src/app/api/orders/[id]/piggyvest-account/route.ts',
      'apps/web/src/app/api/partners/v1/orders/[orderId]/installments/route.ts',
      'apps/web/src/app/api/storefront/customer/wallet/piggyvest-plan/route.ts',
      'apps/web/src/app/api/webhooks/piggyvest/route.ts',
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import {
  eventPipelinePiggyvestInvoiceConfirmAdminPaths as adminPaths,
  eventPipelinePiggyvestInvoiceConfirmCredentialPaths as paths,
} from './event-pipeline-piggyvest-invoice-confirm-credential-paths';

const route = 'apps/web/src/app/api/cron/piggyvest-invoice-confirm/route.ts';
const confirm = 'apps/web/src/lib/piggyvest/order-account-confirm.ts';
const finalizer = 'apps/web/src/lib/payments/finalize-order-gateway-payment.ts';

describe('PiggyVest invoice confirmation authority paths', () => {
  it('pins every credential chain to the one cron route and ends at env.ts', () => {
    expect(paths).toHaveLength(17);
    const routeRooted = paths.filter((path) => path[0] === route);
    expect(routeRooted).toHaveLength(9);
    for (const path of paths) {
      expect([route, confirm]).toContain(path[0]);
      expect(path.at(-1)).toBe('apps/web/src/env.ts');
    }
  });

  it('reaches the finalizer only through the confirmation module', () => {
    for (const path of paths.slice(1)) {
      const from = (path as readonly string[]).indexOf(confirm);
      expect(path.slice(from, from + 2)).toEqual([confirm, finalizer]);
    }
  });

  it('pins the admin chains the same way and ends at the admin factory', () => {
    expect(adminPaths).toHaveLength(8);
    for (const path of adminPaths) {
      const from = (path as readonly string[]).indexOf(confirm);
      expect(path.slice(from, from + 2)).toEqual([confirm, finalizer]);
      expect([route, confirm]).toContain(path[0]);
      expect(path.at(-1)).toBe('apps/web/src/lib/supabase/admin.ts');
    }
  });
});

import { describe, expect, it } from 'vitest';
import { serviceAuthorityGraphFindings } from './event-pipeline-service-authority-graph';

const route = 'apps/web/src/app/api/partners/v1/orders/route.ts';
const sibling = 'apps/web/src/app/api/partners/v1/quotes/route.ts';
const client = 'apps/web/src/lib/checkout/storefront-order-rpc-client.ts';
const signer = 'apps/web/src/lib/supabase/scoped-jwt.ts';
const material = 'apps/web/src/lib/agentic/jwt-signing-material.ts';
const environment = 'apps/web/src/env.ts';

function graph(root: string, routeImport: string) {
  return new Map([
    [root, routeImport],
    [client, "import 'server-only'; import '@/lib/supabase/scoped-jwt';"],
    [signer, "import '@/lib/agentic/jwt-signing-material';"],
    [material, "import { getSupabaseServiceRoleKey } from '@/env';"],
    [environment, 'use(process.env.SUPABASE_SERVICE_ROLE_KEY);'],
  ]);
}

describe('partner credit order signing boundary', () => {
  const useScopedClient =
    "import '@/lib/checkout/storefront-order-rpc-client';";

  it('permits the partner order route to reach the scoped order client', () => {
    expect(
      serviceAuthorityGraphFindings(graph(route, useScopedClient), [route])
    ).toEqual([]);
  });

  it('denies sibling routes the same signing path', () => {
    expect(
      serviceAuthorityGraphFindings(graph(sibling, useScopedClient), [
        sibling,
      ]).join('\n')
    ).toContain(`${sibling}: API import graph reaches credential authority`);
  });

  it('denies a direct JWT signer import from the partner order route', () => {
    expect(
      serviceAuthorityGraphFindings(
        graph(route, "import '@/lib/supabase/scoped-jwt';"),
        [route]
      ).join('\n')
    ).toContain(`${route}: API import graph reaches credential authority`);
  });
});

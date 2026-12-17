import { describe, expect, it } from 'vitest';
import {
  clientCredentialSuffixes,
  eventPipelineJumiaCredentialPaths,
  jumiaApiRoutesUsingClient,
} from './event-pipeline-jumia-credential-paths';
import { eventPipelineJumiaLoaderCredentialPaths } from './event-pipeline-jumia-loader-credential-paths';
import { eventPipelineJumiaServicePaths } from './event-pipeline-jumia-service-paths';

describe('eventPipelineJumiaCredentialPaths', () => {
  it('gives the retired stock route no Jumia credential paths', () => {
    const stockRoute =
      'apps/web/src/app/api/marketplace/jumia/products/stock/route.ts';

    expect(jumiaApiRoutesUsingClient).not.toContain(stockRoute);
    for (const paths of [
      eventPipelineJumiaCredentialPaths,
      eventPipelineJumiaLoaderCredentialPaths,
      eventPipelineJumiaServicePaths,
    ]) {
      expect(paths.some(([root]) => root === stockRoute)).toBe(false);
    }
  });

  it('removes the retired inbound import route from every Jumia authority manifest', () => {
    const retired =
      'apps/web/src/app/api/marketplace/jumia/products/import/route.ts';

    expect(jumiaApiRoutesUsingClient).not.toContain(retired);
    expect(eventPipelineJumiaCredentialPaths.flat()).not.toContain(retired);
    expect(eventPipelineJumiaLoaderCredentialPaths.flat()).not.toContain(
      retired
    );
    expect(eventPipelineJumiaServicePaths.flat()).not.toContain(retired);
  });

  it.each([
    'apps/web/src/app/api/marketplace/jumia/attribute-sets/[attributeSetId]/route.ts',
    'apps/web/src/app/api/marketplace/jumia/destination-context/route.ts',
    'apps/web/src/app/api/marketplace/jumia/categories/route.ts',
    'apps/web/src/app/api/marketplace/jumia/brands/route.ts',
  ])('pins the metadata authorization helper credential chain for %s', (route) => {
    expect(jumiaApiRoutesUsingClient).toContain(route);
    expect(eventPipelineJumiaCredentialPaths).toContainEqual([
      route,
      'apps/web/src/lib/jumia/metadata-request.ts',
      'apps/web/src/lib/jumia/client.ts',
      'apps/web/src/env.ts',
    ]);
  });
  it('includes every audited API-route credential suffix', () => {
    for (const route of jumiaApiRoutesUsingClient) {
      for (const suffix of clientCredentialSuffixes) {
        expect(eventPipelineJumiaCredentialPaths).toContainEqual([
          route,
          ...suffix,
        ]);
      }
    }
  });

  it('registers only the exact preflight route credential roots', () => {
    const preflightRoute =
      'apps/web/src/app/api/marketplace/jumia/products/preflight/route.ts';
    expect(jumiaApiRoutesUsingClient).toContain(preflightRoute);
    expect(jumiaApiRoutesUsingClient).not.toContain(
      'apps/web/src/app/api/marketplace/jumia/products/preflight-preview/route.ts'
    );
    expect(eventPipelineJumiaCredentialPaths).toContainEqual([
      preflightRoute,
      'apps/web/src/lib/jumia/client.ts',
      'apps/web/src/env.ts',
    ]);
  });

  it('includes callback and client persistence paths', () => {
    expect(eventPipelineJumiaCredentialPaths).toContainEqual([
      'apps/web/src/scripts/sync-jumia-orders.ts',
      'apps/web/src/lib/jumia/order-sync.ts',
      'apps/web/src/lib/jumia/client.ts',
      'apps/web/src/env.ts',
    ]);
    expect(eventPipelineJumiaCredentialPaths).toContainEqual([
      'apps/web/src/app/api/marketplace/jumia/callback/runtime-impl.ts',
      'apps/web/src/env.ts',
    ]);
    expect(eventPipelineJumiaCredentialPaths).toContainEqual([
      'apps/web/src/lib/jumia/client.ts',
      'apps/web/src/lib/jumia/jumia-client-token-persistence.ts',
      'apps/web/src/lib/jumia/helpers.ts',
      'apps/web/src/env.ts',
    ]);
  });

  it('pins the server-only credential wrapper paths', () => {
    expect(eventPipelineJumiaServicePaths).toContainEqual([
      'apps/web/src/app/api/marketplace/jumia/products/route.ts',
      'apps/web/src/lib/jumia/client.ts',
      'apps/web/src/lib/jumia/jumia-client-config.ts',
      'apps/web/src/lib/jumia/load-jumia-authorization-grant.ts',
      'apps/web/src/lib/jumia/server-credential-client.ts',
    ]);
    expect(eventPipelineJumiaServicePaths).toContainEqual([
      'apps/web/src/app/api/marketplace/jumia/connect/route.ts',
      'apps/web/src/app/api/marketplace/jumia/connect/post.ts',
      'apps/web/src/app/api/marketplace/jumia/connect/self-authorization-connect-request.ts',
      'apps/web/src/app/api/marketplace/jumia/connect/validate-jumia-self-authorization-for-connect.ts',
      'apps/web/src/lib/jumia/jumia-authorization-refresh-lease.ts',
      'apps/web/src/lib/jumia/load-jumia-authorization-grant.ts',
      'apps/web/src/lib/jumia/server-credential-client.ts',
    ]);
  });
});

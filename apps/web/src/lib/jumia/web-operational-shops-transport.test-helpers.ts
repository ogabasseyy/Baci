import { vi } from 'vitest';
import type {
  JumiaOperationalShopCredential,
  JumiaOperationalShopPermission,
  JumiaOperationalShopScope,
  readJumiaOperationalShops,
} from './web-operational-shops-transport';

export const shopId = '11111111-1111-4111-8111-111111111111';
export const otherShop = '22222222-2222-4222-8222-222222222222';
const merchantId = '33333333-3333-4333-8333-333333333333';
const integrationId = '44444444-4444-4444-8444-444444444444';
const authorizationId = '55555555-5555-4555-8555-555555555555';
export const familyId = '66666666-6666-4666-8666-666666666666';
export const leaseId = '77777777-7777-4777-8777-777777777777';
export const stagingUrl = 'https://vendor-api-staging.jumia.com/shops';
export const productionUrl = 'https://vendor-api.jumia.com/shops';
export const selfAuthorization = {
  environment: 'staging',
  merchantId,
  integrationId,
  shopId,
  grantRevision: '9007199254740993',
  connectionType: 'self_authorization',
  authorizationId,
  countryCode: 'NG',
  marketplaceKey: 'jumia-ng',
} as const satisfies JumiaOperationalShopScope;
export const oauth = {
  environment: 'production',
  merchantId,
  integrationId,
  shopId,
  grantRevision: '1',
  connectionType: 'oauth',
  familyId,
} as const satisfies JumiaOperationalShopScope;
export const ng = {
  name: 'Jumia NG',
  shortCode: 'NG1',
  code: 'jumia-ng',
  countryCode: 'NG',
  status: 'ACTIVE',
};
export const gh = {
  name: 'Jumia GH',
  shortCode: 'GH1',
  code: 'jumia-gh',
  countryCode: 'GH',
  status: 'ACTIVE',
};

export function shop(id: string, ...businessClients: unknown[]) {
  return {
    id,
    name: 'Synthetic shop',
    email: 'shop@example.test',
    businessClients,
  };
}

export function response(body: unknown, init?: ResponseInit, url = stagingUrl) {
  return Object.defineProperty(Response.json(body, init), 'url', {
    value: url,
  });
}

export function setup(scope: JumiaOperationalShopScope = selfAuthorization) {
  const controller = new AbortController();
  const isCurrent = vi.fn<JumiaOperationalShopPermission['isCurrent']>(
    () => true
  );
  const permission: JumiaOperationalShopPermission = {
    purpose: 'operational-shops',
    leaseId,
    scope,
    expiresAt: Date.now() + 5000,
    isCurrent,
  };
  const credential: JumiaOperationalShopCredential = {
    scope: { ...scope },
    accessToken: 'synthetic-shop-credential',
    tokenExpiresAt: Date.now() + 5000,
  };
  const url = scope.environment === 'staging' ? stagingUrl : productionUrl;
  const consume = vi.fn(() => true);
  type Ports = NonNullable<Parameters<typeof readJumiaOperationalShops>[1]>;
  const reserve = vi.fn<Ports['reserve']>(async () => ({ consume }));
  const send = vi.fn<Ports['send']>(async () =>
    response([shop(shopId, ng)], {}, url)
  );
  const input = { permission, credential, signal: controller.signal };
  const ports = { reserve, send };
  return { controller, input, ports, consume, isCurrent };
}

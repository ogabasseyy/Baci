import assert from 'node:assert/strict';
import { createFixtureDb } from './offline-fixture-db.mjs';

const oauth = {
  platform: 'jumia',
  is_active: true,
  id: 'oauth-integration',
  merchant_id: 'oauth-merchant',
  shop_id: 'oauth-shop',
  country_code: 'NG',
  marketplace_key: 'oauth',
  connection_method: 'oauth',
  jumia_authorization_id: null,
  last_sync_at: '2026-12-16T00:00:00Z',
  sync_config: { orders: true, stock: false },
  access_token: 'synthetic-oauth',
  refresh_token: 'unused-synthetic-refresh',
  token_expires_at: '2100-01-01T00:00:00Z',
};
const selfAuthorization = {
  ...oauth,
  id: 'self-integration',
  merchant_id: 'self-merchant',
  shop_id: 'self-shop',
  marketplace_key: 'ng-client',
  connection_method: 'self_authorization',
  jumia_authorization_id: 'self-grant',
};

function orderPage(integration, second = false) {
  return {
    orders: [
      {
        id: `${integration.id}-order${second ? '-2' : ''}`,
        number: second ? '43' : '42',
        status: 'PENDING',
        createdAt: '2026-12-16T01:00:00Z',
        updatedAt: '2026-12-16T01:00:00Z',
        shippingAddress: {
          firstName: 'Synthetic',
          lastName: 'Buyer',
          address: 'Fixture only',
          city: 'Fixture',
          postalCode: '',
          ward: '',
          region: '',
          countryName: 'Nigeria',
        },
        totalAmount: { currency: 'NGN', value: 100 },
      },
    ],
    isLastPage: true,
  };
}

export function createFixture(
  t,
  {
    edge = false,
    listOrders = (_window, page) => page,
    oauthStock = () => false,
  } = {}
) {
  const forbidden = [];
  const writes = [];
  const notifications = [];
  const reads = [];
  const orderWindows = [];
  const credentials = Object.freeze({ fixture: 'scoped-credential-client' });
  const deny = (action) => {
    forbidden.push(action);
    throw Error(`Retirement boundary: ${action}`);
  };
  const integrations = structuredClone([oauth, selfAuthorization]);
  if (edge) integrations[0].sync_config.order_owner = 'edge';
  const owners = edge
    ? [
        {
          integration_id: oauth.id,
          merchant_id: oauth.merchant_id,
          shop_id: oauth.shop_id,
        },
      ]
    : [];
  const data = {
    jumia_edge_expo_delivery: [],
    jumia_legacy_edge_owners: owners,
    marketplace_integrations: integrations,
    orders: [],
    jumia_orders: [],
    push_notification_attempts: [],
    push_tokens: [
      {
        merchant_id: oauth.merchant_id,
        token: 'synthetic-device',
        app_type: 'admin',
        is_active: true,
      },
    ],
  };
  function orderListing(row, url) {
    const { searchParams } = url;
    const nextToken = searchParams.get('nextToken');
    const window = [
      row.id,
      nextToken,
      searchParams.get('updatedAfter'),
      searchParams.get('updatedBefore'),
    ];
    orderWindows.push(window);
    return listOrders(window, orderPage(row, nextToken !== null));
  }
  const db = createFixtureDb({
    data,
    writes,
    integrations,
    oauthStock,
    deny,
    getFixture: () => fixture,
  });
  const fixture = {
    integrations,
    slots: [],
    slotError: null,
    allowSlot: true,
    reservations: [],
    db,
    credentials,
    deny,
    reads,
    orderWindows,
    writes,
    notifications,
    cursor: (id) => integrations.find((row) => row.id === id)?.last_sync_at,
    assertNoCatalog() {
      assert.deepEqual(
        forbidden,
        [],
        'Order work crossed the retired catalog boundary'
      );
    },
    orderClient(dbArg, merchantId, integrationId, options) {
      assert.equal(dbArg, db);
      assert.equal(options.credentialClient, credentials);
      const row = integrations.find((row) => row.id === integrationId);
      assert.equal(merchantId, row.merchant_id);
      return {
        request(method, path) {
          const url = new URL(path, 'https://jumia.invalid');
          reads.push([integrationId, method, url.pathname]);
          if (method === 'GET' && url.pathname === '/orders') {
            assert.equal(url.searchParams.get('shopId'), row.shop_id);
            assert.equal(
              url.searchParams.get('country'),
              row.connection_method === 'self_authorization'
                ? row.country_code
                : null
            );
            const page = orderListing(row, url);
            if (!page)
              throw new Error('Jumia API error: 403 - synthetic refusal');
            return page;
          }
          if (method === 'GET' && url.pathname === '/orders/items') {
            const orderId = url.searchParams.get('orderId');
            assert.ok(
              [`${row.id}-order`, `${row.id}-order-2`].includes(orderId)
            );
            return {
              items: [
                {
                  id: `${orderId}-item`,
                  status: 'PENDING',
                  itemPrice: 100,
                  paidPrice: 100,
                  shippingAmount: 0,
                  taxAmount: 0,
                  voucherAmount: 0,
                  product: {
                    name: 'Synthetic item',
                    sellerSku: 'fixture-sku',
                    imageUrl: 'https://image.invalid/item',
                  },
                },
              ],
            };
          }
          return deny(`VPS provider ${method} ${url.pathname}`);
        },
      };
    },
    notify(merchantId, _title, _body, payload, channel) {
      notifications.push([
        merchantId,
        payload.jumia_order_id,
        payload.order_id,
        channel,
      ]);
      return Promise.resolve({ sent: 1, failed: 0, errors: [] });
    },
  };
  globalThis.jumiaRetirementPorts = fixture;
  t.after(() => {
    delete globalThis.jumiaRetirementPorts;
  });
  t.mock.method(console, 'log', () => undefined);
  t.mock.method(console, 'error', () => undefined);
  t.mock.method(globalThis, 'fetch', async (resource, init) => {
    let request;
    try {
      request = new Request(resource, init);
    } catch {
      return deny('HTTP request could not be normalized');
    }
    const url = new URL(request.url);
    const { method } = request;
    if (
      url.hostname === 'vendor-api-staging.jumia.com' &&
      method === 'GET' &&
      url.pathname === '/orders'
    ) {
      assert.equal(
        request.headers.get('authorization'),
        'Bearer synthetic-oauth'
      );
      assert.equal(url.searchParams.get('shopId'), oauth.shop_id);
      reads.push([oauth.id, method, url.pathname]);
      const page = orderListing(oauth, url);
      return page
        ? Response.json(page)
        : new Response('synthetic refusal', { status: 403 });
    }
    if (
      url.hostname === 'exp.host' &&
      method === 'POST' &&
      url.pathname === '/--/api/v2/push/getReceipts'
    ) {
      const { ids } = await request.json();
      return Response.json({
        data: Object.fromEntries(ids.map((id) => [id, { status: 'ok' }])),
      });
    }
    if (
      url.hostname === 'exp.host' &&
      method === 'POST' &&
      url.pathname === '/--/api/v2/push/send'
    ) {
      const [{ to, data }] = await request.json();
      notifications.push([to, data.type, data.jumia_order_number]);
      return Response.json({
        data: [
          { status: 'ok', id: `synthetic-ticket-${notifications.length}` },
        ],
      });
    }
    return deny(`HTTP ${method} ${url.pathname}`);
  });
  return fixture;
}

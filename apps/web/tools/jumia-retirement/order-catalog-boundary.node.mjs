import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { createFixture } from './offline-fixture.mjs';

const root = new URL('../../../../', import.meta.url);
const web = new URL('apps/web/src/', root);
const edge = new URL('supabase/functions/', root);
const edgeEntrypoint = new URL('sync-jumia-orders/index.ts', edge);
const cronPath = '/api/cron/jumia-order-sync';

// Keep the actual entrypoints and order code. Replace only the host, provider,
// database clients and schema imports at the synthetic transport boundary.
const ports = {
  'dotenv/config': '',
  'jsr:@supabase/functions-js/edge-runtime.d.ts': '',
  'jsr:@supabase/supabase-js@2':
    'export const createClient = () => ports().db;',
  'server-only': '',
  'lib/jumia/jumia-single-https-attempt.ts':
    "export const sendJumiaSingleHttpsAttempt = () => ports().deny('unexpected direct send');",
  '@/lib/logger': 'export const logger = { info() {}, warn() {}, error() {} };',
  '@/schemas/jumia': `
    export const JumiaOrderItemsResponseSchema = {};
    export const JumiaOrdersResponseSchema = {};
    export const JumiaShipmentProvidersResponseSchema = {};
  `,
  'lib/supabase/service.ts':
    'export const createServiceClient = () => ports().db;',
  'lib/jumia/server-credential-client.ts':
    'export const createJumiaCredentialServiceClient = () => ports().credentials;',
  'lib/jumia/client.ts': `
    export const JumiaClient = { forIntegration: (...args) => ports().orderClient(...args) };
  `,
  'lib/expo-push.ts': `export const notifyMerchant = (...args) => ports().notify(...args);`,
  'lib/jumia/sync-jumia-stock-integration.ts': `
    export const syncJumiaStockForIntegration = () => ports().deny('VPS stock worker');
  `,
};

function stub(source) {
  return {
    shortCircuit: true,
    url: `data:text/javascript,${encodeURIComponent(`const ports = () => globalThis.jumiaRetirementPorts;\n${source}`)}`,
  };
}

function filterValue(filters, column) {
  return filters.find((filter) => filter.column === column)?.value;
}

export function writesFor(fixture, table, operation) {
  return fixture.writes.filter(
    (event) => event.table === table && event.operation === operation
  );
}

function assertCursorAdvances(fixture, integrationIds) {
  const advances = writesFor(fixture, 'marketplace_integrations', 'update');
  assert.deepEqual(
    advances.map(({ filters }) => filterValue(filters, 'id')),
    integrationIds
  );
  for (const { payload } of advances) {
    assert.equal(payload.sync_error, null);
    assert.ok(Number.isFinite(Date.parse(payload.last_sync_at)));
  }
}

const loader = registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL;
    if (!parent?.startsWith(web.href) && !parent?.startsWith(edge.href)) {
      return nextResolve(specifier, context);
    }
    if (Object.hasOwn(ports, specifier)) return stub(ports[specifier]);
    if (['node:crypto', 'node:process', 'node:url'].includes(specifier)) {
      return nextResolve(specifier, context);
    }
    const url = specifier.startsWith('@/')
      ? new URL(specifier.slice(2), web)
      : specifier.startsWith('.')
        ? new URL(specifier, parent)
        : null;
    assert.ok(
      url?.href.startsWith(web.href) || url?.href.startsWith(edge.href),
      `Unmocked runtime dependency: ${specifier}`
    );
    if (!url.pathname.endsWith('.ts')) url.pathname += '.ts';
    const webPath = url.href.slice(web.href.length);
    if (url.href.startsWith(web.href) && Object.hasOwn(ports, webPath)) {
      return stub(ports[webPath]);
    }
    return { shortCircuit: true, url: url.href };
  },
  load(url, context, nextLoad) {
    if (url.startsWith(web.href) || url.startsWith(edge.href)) {
      return {
        shortCircuit: true,
        format: 'module',
        source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), {
          mode: 'transform',
        }),
      };
    }
    return nextLoad(url, context);
  },
});

export async function runVps() {
  const { runJumiaOrderSyncCli } = await import(
    new URL('scripts/sync-jumia-orders.ts', web)
  );
  return runJumiaOrderSyncCli();
}

let edgeHandler;
export async function runEdge(secret = 'fixture-scheduler') {
  if (!edgeHandler) {
    globalThis.Deno = {
      env: {
        get: (name) =>
          ({
            SUPABASE_URL: 'https://db.invalid',
            SUPABASE_SERVICE_ROLE_KEY: 'fixture-only',
            JUMIA_ENVIRONMENT: 'staging',
            JUMIA_CLIENT_ID: 'fixture-client',
            JUMIA_ORDER_SCHEDULER_SECRET: 'fixture-scheduler',
          })[name],
      },
      serve: (callback) => {
        edgeHandler = callback;
      },
    };
    try {
      await import(edgeEntrypoint);
    } finally {
      delete globalThis.Deno;
    }
  }
  return edgeHandler(
    new Request('https://edge.invalid/sync-jumia-orders', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fixture-only',
        'x-jumia-scheduler': secret,
      },
    })
  );
}

if (import.meta.main) {
  const stockUrl = 'https://vendor-api-staging.jumia.com/feeds/products/stock';
  for (const [name, input, init] of [
    ['URL', stockUrl, { method: 'POST' }],
    ['Request', new Request(stockUrl, { method: 'POST' }), undefined],
    ['Request + init', new Request(stockUrl), { method: 'POST' }],
  ]) {
    test(`negative control: a caught ${name} catalog attempt still fails the boundary`, async (t) => {
      const fixture = createFixture(t);
      await fetch(input, init).catch(() => undefined);
      assert.throws(() => fixture.assertNoCatalog(), {
        actual: ['HTTP POST /feeds/products/stock'],
      });
    });
  }

  test('VPS CLI imports and notifies OAuth and Self Authorization orders with catalog closed', async (t) => {
    const fixture = createFixture(t);
    const exit = await runVps();
    assert.equal(exit, 0, console.log.mock.calls[0]?.arguments[0]);
    fixture.assertNoCatalog();
    assert.deepEqual(fixture.reads, [
      ['oauth-integration', 'GET', '/orders'],
      ['oauth-integration', 'GET', '/orders/items'],
      ['self-integration', 'GET', '/orders'],
      ['self-integration', 'GET', '/orders/items'],
    ]);
    assert.deepEqual(
      writesFor(fixture, 'orders', 'insert').map(({ payload }) => [
        payload.merchant_id,
        payload.external_id,
      ]),
      [
        ['oauth-merchant', 'oauth-integration-order'],
        ['self-merchant', 'self-integration-order'],
      ]
    );
    assert.deepEqual(
      writesFor(fixture, 'jumia_orders', 'upsert').map(({ payload }) => [
        payload.jumia_order_id,
        payload.baci_order_id,
      ]),
      [
        ['oauth-integration-order', 'canonical-oauth-integration-order'],
        ['self-integration-order', 'canonical-self-integration-order'],
      ]
    );
    assert.deepEqual(fixture.notifications, [
      [
        'oauth-merchant',
        'oauth-integration-order',
        'canonical-oauth-integration-order',
        'orders',
      ],
      [
        'self-merchant',
        'self-integration-order',
        'canonical-self-integration-order',
        'orders',
      ],
    ]);
    assert.deepEqual(
      writesFor(fixture, 'jumia_orders', 'update').map(
        ({ payload, filters }) => [
          filterValue(filters, 'merchant_id'),
          filterValue(filters, 'jumia_order_id'),
          payload.notification_sent,
        ]
      ),
      [
        ['oauth-merchant', 'oauth-integration-order', true],
        ['self-merchant', 'self-integration-order', true],
      ]
    );
    assertCursorAdvances(fixture, ['oauth-integration', 'self-integration']);
  });

  test('Edge refuses a bearer alone, a different scheduler and unavailable quota', async (t) => {
    const fixture = createFixture(t, { edge: true });
    for (const secret of ['', 'wrong']) {
      assert.equal((await runEdge(secret)).status, 401);
    }
    assert.deepEqual(fixture.writes, []);
    fixture.allowSlot = false;
    const denied = await runEdge();
    const result = await denied.json();
    assert.equal(result.success, false);
    assert.equal(result.errors.length, 1);
    assert.equal(fixture.reservations.length, 2);
    fixture.slotError = { message: 'unavailable' };
    await runEdge();
    assert.equal(fixture.reservations.length, 3);
    assert.deepEqual(fixture.reads, []);
    assert.deepEqual(fixture.notifications, []);
  });

  test('Edge resumes a fast five-page listing after an explicit denial', async (t) => {
    let page = 0;
    const fixture = createFixture(t, {
      edge: true,
      listOrders: () => {
        page++;
        return { orders: [], isLastPage: page === 5, nextToken: String(page) };
      },
    });
    fixture.slots.push(true, true, true, true, false, true);
    const result = await runEdge();
    assert.equal((await result.json()).success, true);
    assert.equal(page, 5);
    assert.equal(fixture.reservations.length, 6);
    assertCursorAdvances(fixture, ['oauth-integration']);
  });

  test('Edge ignores non-owned and opted-out stores', async (t) => {
    const fixture = createFixture(t, { edge: true });
    fixture.integrations[0].shop_id = 'retargeted';
    await runEdge();
    fixture.integrations[0].shop_id = 'oauth-shop';
    fixture.integrations[0].sync_config = { orders: false };
    await runEdge();
    assert.deepEqual(fixture.reads, []);
    assert.deepEqual(fixture.writes, []);
  });

  test('the same integration cannot run on both schedulers', async (t) => {
    const fixture = createFixture(t, { edge: true });
    assert.equal(await runVps(), 0);
    assert.deepEqual(
      fixture.reads.map(([owner]) => owner),
      ['self-integration', 'self-integration']
    );
    assert.equal((await runEdge()).status, 200);
    assert.deepEqual(fixture.reservations, [
      {
        p_integration_id: 'oauth-integration',
        p_merchant_id: 'oauth-merchant',
        p_shop_id: 'oauth-shop',
        p_worker: 'edge',
      },
    ]);
    fixture.assertNoCatalog();
  });

  test('Edge entrypoint caches and notifies OAuth orders without taking Self Authorization or catalog work', async (t) => {
    const fixture = createFixture(t, { edge: true });
    const response = await runEdge();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      success: true,
      synced: 1,
      newOrders: 1,
      integrations: 1,
    });
    fixture.assertNoCatalog();
    assert.deepEqual(fixture.reads, [['oauth-integration', 'GET', '/orders']]);
    assert.deepEqual(
      writesFor(fixture, 'jumia_orders', 'upsert').flatMap(({ payload }) =>
        payload.map((row) => [row.merchant_id, row.jumia_order_id])
      ),
      [['oauth-merchant', 'oauth-integration-order']]
    );
    assert.deepEqual(fixture.notifications, [
      ['synthetic-device', 'jumia_order', '42'],
    ]);
    assert.deepEqual(
      writesFor(fixture, 'jumia_orders', 'update').map(
        ({ payload, filters }) => [
          filterValue(filters, 'merchant_id'),
          filterValue(filters, 'jumia_order_id'),
          payload.notification_sent,
        ]
      ),
      [['oauth-merchant', ['oauth-integration-order'], true]]
    );
    assertCursorAdvances(fixture, ['oauth-integration']);
  });

  test('the source-only Web scheduler cannot replace the order workers yet', async (t) => {
    const fixture = createFixture(t);
    const { POST } = await import(
      new URL('app/api/cron/jumia-order-sync/route.ts', web)
    );
    const response = await POST(
      new Request(`https://web.invalid${cronPath}`, {
        method: 'POST',
        headers: { authorization: 'Bearer fixture-only' },
      })
    );
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { status: 'unavailable' });
    assert.deepEqual(fixture.writes, []);
    assert.deepEqual(fixture.notifications, []);
    fixture.assertNoCatalog();
    for (const path of ['vercel.json', 'apps/web/vercel.json']) {
      const { crons = [] } = JSON.parse(
        readFileSync(new URL(path, root), 'utf8')
      );
      assert.ok(
        !crons.some(({ path }) => path === cronPath),
        `Unexpected Web schedule in ${path}`
      );
    }
  });
}

test.after(() => loader.deregister());

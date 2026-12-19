import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFixture } from './offline-fixture.mjs';
import { runEdge, runVps, writesFor } from './order-catalog-boundary.node.mjs';

const firstRun = '2026-12-17T01:02:03Z';
const nextRun = '2026-12-17T01:22:03Z';
const initialCursor = '2026-12-16T00:00:00Z';
const continuation = 'second/page+token';

function setClock(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(firstRun) + 456 });
}

function cursorFixture(
  t,
  listingMode,
  { edge = true, invalidPage = { isLastPage: false }, oauthStock } = {}
) {
  const seen = new Set();
  return createFixture(t, {
    edge,
    oauthStock,
    listOrders(window, page) {
      const key = JSON.stringify(window);
      assert.ok(!seen.has(key), 'Unexpected repeated fixture order page');
      seen.add(key);
      const [, requestedToken] = window;
      const mode = listingMode();
      if (requestedToken === null) {
        return mode === 'empty'
          ? { orders: [], isLastPage: true }
          : { ...page, isLastPage: false, nextToken: continuation };
      }
      assert.equal(requestedToken, continuation);
      if (mode === 'refused-second') return null;
      return mode === 'invalid-second' ? { ...page, ...invalidPage } : page;
    },
  });
}

async function edgeOutcome() {
  const response = await runEdge();
  assert.equal(response.status, 200);
  const body = await response.json();
  // The Edge entrypoint reports merchant-specific errors in the response body.
  return { errors: body.errors ?? [], synced: body.synced };
}

async function vpsOutcome() {
  const start = console.log.mock.calls.length;
  const code = await runVps();
  const [
    {
      arguments: [summary],
    },
  ] = console.log.mock.calls.slice(start);
  const { errors, synced } = JSON.parse(summary);
  assert.equal(code, errors.length > 0 ? 1 : 0);
  return { errors, synced };
}

const runtimes = [
  {
    name: 'VPS CLI (OAuth and Self Authorization)',
    run: vpsOutcome,
    integrationIds: ['oauth-integration', 'self-integration'],
    initialLower: '2026-12-15T23:50:00Z',
    nextLower: '2026-12-17T00:52:03Z',
  },
  {
    name: 'Edge entrypoint (OAuth only)',
    run: edgeOutcome,
    integrationIds: ['oauth-integration'],
    initialLower: '2026-12-16T00:00:00Z',
    nextLower: '2026-12-17T01:02:03Z',
  },
];

function pageWindows(ids, lower, upper) {
  return ids.flatMap((id) => [
    [id, null, lower, upper],
    [id, continuation, lower, upper],
  ]);
}

function cursorWrites(fixture) {
  return writesFor(fixture, 'marketplace_integrations', 'update').map(
    ({ payload, filters }) => [
      filters.find(({ column }) => column === 'id')?.value,
      payload,
    ]
  );
}

function assertCompletedPages(fixture, ids, upper) {
  assert.deepEqual(
    fixture.writes.flatMap(({ table, operation, payload, filters }) => {
      if (table === 'jumia_orders' && operation === 'upsert') {
        return [payload]
          .flat()
          .map(({ jumia_order_id }) => ['cached', jumia_order_id]);
      }
      if (
        table === 'marketplace_integrations' &&
        Object.hasOwn(payload, 'last_sync_at')
      ) {
        return [
          [
            'cursor',
            filters.find(({ column }) => column === 'id')?.value,
            payload.last_sync_at,
          ],
        ];
      }
      return [];
    }),
    ids.flatMap((id) => [
      ['cached', `${id}-order`],
      ['cached', `${id}-order-2`],
      ['cursor', id, upper],
    ]),
    'A cursor must commit the listing upper bound only after both pages are cached'
  );
}

function assertHeld(fixture, outcome, ids, initialLower, errorPattern) {
  fixture.assertNoCatalog();
  assert.deepEqual(
    fixture.reads.filter(([, , path]) => path === '/orders/items'),
    [],
    'A refused listing must not fetch items from partial pages'
  );
  assert.deepEqual(
    fixture.orderWindows,
    pageWindows(ids, initialLower, firstRun)
  );
  assert.deepEqual(
    ids.map(fixture.cursor),
    ids.map(() => initialCursor),
    'A refused listing must not advance the durable cursor'
  );
  assert.equal(outcome.synced, 0);
  assert.equal(outcome.errors.length, ids.length);
  for (const error of outcome.errors) assert.match(error, errorPattern);
  assert.deepEqual(
    fixture.writes.map(({ table }) => table),
    ids.map(() => 'marketplace_integrations')
  );
  assert.deepEqual(fixture.notifications, []);
  const stamped = cursorWrites(fixture);
  assert.deepEqual(
    stamped.map(([id]) => id),
    ids
  );
  for (const [, patch] of stamped) {
    assert.match(patch.sync_error, errorPattern);
    assert.equal(Object.hasOwn(patch, 'last_sync_at'), false);
  }
}

async function assertRecovery(t, fixture, run, ids, initialLower) {
  t.mock.timers.setTime(Date.parse(nextRun) + 789);
  assert.deepEqual(await run(), { errors: [], synced: ids.length * 2 });
  fixture.assertNoCatalog();
  assert.deepEqual(fixture.orderWindows, [
    ...pageWindows(ids, initialLower, firstRun),
    ...pageWindows(ids, initialLower, nextRun),
  ]);
  assertCompletedPages(fixture, ids, nextRun);
}

for (const {
  name,
  run,
  integrationIds: ids,
  initialLower,
  nextLower,
} of runtimes) {
  test(`${name}: writes the completed window and uses it on a later poll`, async (t) => {
    setClock(t);
    let mode = 'two-pages';
    const fixture = cursorFixture(t, () => mode, { edge: run === edgeOutcome });

    assert.deepEqual(await run(), { errors: [], synced: ids.length * 2 });
    fixture.assertNoCatalog();
    assert.deepEqual(
      fixture.orderWindows,
      pageWindows(ids, initialLower, firstRun)
    );
    assertCompletedPages(fixture, ids, firstRun);

    mode = 'empty';
    t.mock.timers.setTime(Date.parse(nextRun) + 789);
    assert.deepEqual(await run(), { errors: [], synced: 0 });
    fixture.assertNoCatalog();
    assert.deepEqual(fixture.orderWindows, [
      ...pageWindows(ids, initialLower, firstRun),
      ...ids.map((id) => [id, null, nextLower, nextRun]),
    ]);
    assert.deepEqual(
      cursorWrites(fixture).map(([id, { last_sync_at, sync_error }]) => [
        id,
        last_sync_at,
        sync_error,
      ]),
      [firstRun, nextRun].flatMap((bound) => ids.map((id) => [id, bound, null]))
    );
  });

  test(`${name}: a refused second page holds the cursor and remains retryable`, async (t) => {
    setClock(t);
    let mode = 'refused-second';
    const fixture = cursorFixture(t, () => mode, { edge: run === edgeOutcome });

    assertHeld(fixture, await run(), ids, initialLower, /Jumia API error: 403/);

    mode = 'two-pages';
    await assertRecovery(t, fixture, run, ids, initialLower);
  });
}

test('VPS holds both auth modes when a nonterminal order page omits its continuation token', async (t) => {
  setClock(t);
  const fixture = cursorFixture(t, () => 'invalid-second', { edge: false });
  assertHeld(
    fixture,
    await vpsOutcome(),
    ['oauth-integration', 'self-integration'],
    '2026-12-15T23:50:00Z',
    /isLastPage=false but no nextToken/
  );
});

const invalidContinuationPages = [
  ['missing token', undefined],
  ['null token', null],
  ['empty token', ''],
  ['blank token', ' \t'],
  ['non-string token', 17],
].map(([label, nextToken]) => [
  label,
  { isLastPage: false, nextToken },
  /no usable continuation token/,
]);
const invalidEnvelopePages = [
  ['missing orders', { orders: undefined }],
  ['null orders', { orders: null }],
  ['object orders', { orders: {} }],
  ['string orders', { orders: '' }],
  ['missing terminal flag', { isLastPage: undefined, nextToken: 'third-page' }],
  ['null terminal flag', { isLastPage: null, nextToken: 'third-page' }],
  [
    'non-boolean terminal flag',
    { isLastPage: 'false', nextToken: 'third-page' },
  ],
].map(([label, page]) => [label, page, /invalid order listing envelope/i]);

for (const [label, invalidPage, errorPattern] of [
  ...invalidContinuationPages,
  ...invalidEnvelopePages,
]) {
  test(`Edge holds and retries a second page with ${label}`, async (t) => {
    setClock(t);
    let mode = 'invalid-second';
    const ids = ['oauth-integration'];
    const fixture = cursorFixture(t, () => mode, {
      invalidPage,
      oauthStock: () => mode === 'invalid-second',
    });

    assertHeld(fixture, await edgeOutcome(), ids, initialCursor, errorPattern);
    mode = 'two-pages';
    await assertRecovery(t, fixture, edgeOutcome, ids, initialCursor);
  });
}

test('Edge refusal does not reach catalog work even when legacy stock is enabled', async (t) => {
  setClock(t);
  const fixture = cursorFixture(t, () => 'invalid-second', {
    oauthStock: () => true,
  });
  assertHeld(
    fixture,
    await edgeOutcome(),
    ['oauth-integration'],
    initialCursor,
    /no usable continuation token/
  );
});

import { vi } from 'vitest';
import { item, order } from './order-sync.test-helpers';
import {
  attestSql,
  carrySql,
  finishSql,
  id,
  importSql,
  prefix,
} from './web-order-native-oauth-effects.test-helpers';
import { runJumiaWebNativeOAuthOrderPass } from './web-order-native-oauth-pass';

export const claimSql =
  'SELECT jumia_order_private.claim_native_oauth_order_notification(p_lease => $1::uuid,p_order => $2::text,p_canonical => $3::uuid) AS result';
export const confirmSql =
  'SELECT jumia_order_private.confirm_native_oauth_order_notification(p_lease => $1::uuid,p_order => $2::text,p_canonical => $3::uuid,p_attempt => $4::uuid) AS result';
export const unresolved = Promise.withResolvers<never>().promise;
type Ports = Parameters<typeof runJumiaWebNativeOAuthOrderPass>[1];
type Session = NonNullable<Awaited<ReturnType<Ports['acquireSession']>>>;
type Phase = 'attest' | 'import' | 'carry' | 'claim' | 'confirm' | 'finish';

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Expected a synthetic object');
  return Object.fromEntries(Object.entries(value));
}

export function ready(window: unknown, status = 'pending') {
  const descriptor = object(window);
  if (!Array.isArray(descriptor.members)) throw Error('No synthetic manifest');
  return {
    ...descriptor,
    status: 'ready',
    members: descriptor.members.map(
      (member): Record<string, unknown> => ({
        ...object(member),
        status,
      })
    ),
  };
}

export function setup(mode: 'first' | 'retained' = 'first') {
  const startedAt = Date.now();
  const controller = new AbortController();
  const shopId = id(4);
  const leaseId = id(3);
  const selection = {
    windowId: leaseId,
    leaseId,
    environment: 'staging',
    credentialVersion: '8',
    priorCursor: '2026-04-25T08:00:00Z',
    updatedAfter: '2026-04-25T08:00:00Z',
    checkpoint: '2026-04-25T08:10:00Z',
    expiresAt: startedAt + 60_000,
    row: {
      id: id(2),
      merchant_id: id(1),
      shop_id: shopId,
      country_code: null,
      marketplace_key: 'oauth',
      connection_method: 'oauth',
      jumia_authorization_id: null,
      sync_config: { orders: true },
      platform: 'jumia',
      is_active: true,
    },
    oauthAuthority: {
      connectionType: 'oauth',
      shopId,
      familyId: id(5),
      credentialVersion: '8',
      orderCountries: ['GH', 'NG'],
    },
  };
  const nomination = { status: 'committed', mode, selection };
  const orders = [
    {
      ...order,
      id: 'ng-order',
      number: '101',
      shopIds: [shopId],
    },
    {
      ...order,
      id: 'gh-order',
      number: '202',
      shopIds: [shopId],
      country: { code: 'GH', name: 'Ghana', currencyCode: 'GHS' },
      totalAmount: { currency: 'GHS', value: 250_000 },
      totalAmountLocal: { currency: 'GHS', value: 250_000 },
    },
  ];
  const sample = (entry: (typeof orders)[number]) => ({
    orderId: entry.id,
    orderNumber: entry.number,
    items: [
      {
        ...item,
        id: `${entry.id}-item`,
        shopId,
        country: entry.country,
      },
    ],
  });
  const events: string[] = [];
  const queries: { phase: Phase; args: unknown[] }[] = [];
  const losses = new Set<Phase>();
  const dispositions: string[] = [];
  const priorDelivered = new Set<string>();
  const sqlValues = new Map<Phase, (args: unknown[]) => unknown>();
  const listingPages: unknown[] = [];
  const itemSamples = new Map<string, unknown>();
  const current = vi.fn<Ports['isCurrentNomination']>(() => true);
  let readPermit = false;
  const acquireSession = vi.fn<Ports['acquireSession']>(() => {
    let state: ReturnType<Session['getTransactionStatus']> = 'I';
    let phase: Phase | undefined;
    const session: Session = {
      getTransactionStatus: () => state,
      dispose: (disposition) => {
        dispositions.push(disposition);
        return true;
      },
      query: (sql, args = []) =>
        Promise.resolve().then(() => {
          if (sql === prefix[0]?.[0]) {
            state = 'T';
            return { command: 'BEGIN', rows: [] };
          }
          if (sql === prefix[1]?.[0]) return { command: 'SET', rows: [] };
          if (sql === 'SHOW fsync')
            return { command: 'SHOW', rows: [{ fsync: 'on' }] };
          if (sql === 'COMMIT' && phase) {
            state = 'I';
            events.push(`commit:${phase}`);
            if (losses.has(phase)) throw Error('Synthetic lost commit reply');
            return { command: 'COMMIT', rows: [] };
          }
          if (sql === attestSql) phase = 'attest';
          else if (sql === importSql) phase = 'import';
          else if (sql === carrySql) phase = 'carry';
          else if (sql === claimSql) phase = 'claim';
          else if (sql === confirmSql) phase = 'confirm';
          else if (sql === finishSql) phase = 'finish';
          else throw Error('Unexpected or legacy order command');
          queries.push({ phase, args });
          events.push(`select:${phase}`);
          const chosen = sqlValues.get(phase);
          const result = chosen
            ? chosen(args)
            : phase === 'attest'
              ? ready(JSON.parse(String(args[0])))
              : phase === 'import'
                ? {
                    jumiaOrderId: args[1],
                    canonicalId: id(args[1] === 'ng-order' ? 6 : 7),
                  }
                : phase === 'claim' && !priorDelivered.has(String(args[1]))
                  ? {
                      status: 'claimed',
                      attemptId: id(8),
                      expiresAt: selection.expiresAt,
                    }
                  : phase === 'finish' || phase === 'carry'
                    ? true
                    : { status: 'delivered' };
          return { command: 'SELECT', rows: [{ result }] };
        }),
    };
    return Promise.resolve(session);
  });
  const sendNotification = vi.fn<Ports['sendNotification']>((scope) => {
    events.push(`send:${scope.jumiaOrderId}`);
    return Promise.resolve(true);
  });
  const reserveVendorSlot = vi.fn<Ports['reserveVendorSlot']>(() => {
    events.push('reserve');
    return Promise.resolve({
      consume: () => {
        if (readPermit) throw Error('Earlier synthetic permit was not used');
        readPermit = true;
        return true;
      },
    });
  });
  const sendVendorRead = vi.fn<Ports['sendVendorRead']>((raw) =>
    Promise.resolve().then(() => {
      if (!readPermit) throw Error('Unmetered order read');
      readPermit = false;
      const url = new URL(raw);
      events.push(`read:${url.pathname}`);
      if (url.pathname === '/orders')
        return Response.json(
          listingPages.shift() ?? { orders, isLastPage: true, nextToken: null }
        );
      if (url.pathname !== '/orders/items')
        throw Error('Unknown provider read');
      const listing = orders.find(
        ({ id: orderId }) => orderId === url.searchParams.get('orderId')
      );
      if (!listing) throw Error('Unknown provider order');
      return Response.json(itemSamples.get(listing.id) ?? sample(listing));
    })
  );
  const readBackNativeOAuthOrderManifest = vi.fn<
    Ports['readBackNativeOAuthOrderManifest']
  >((window) => {
    events.push('readback');
    return Promise.resolve({ status: 'committed', value: ready(window) });
  });
  const loadCredential = vi.fn<Ports['loadCredential']>((scope) =>
    Promise.resolve({
      scope,
      version: '8',
      accessToken: 'synthetic-order-token',
      tokenExpiresAt: startedAt + 3_600_000,
    })
  );
  return {
    controller,
    nomination,
    selection,
    orders,
    sample,
    events,
    queries,
    losses,
    dispositions,
    priorDelivered,
    sqlValues,
    listingPages,
    itemSamples,
    current,
    ports: {
      acquireSession,
      isCurrentNomination: current,
      sendNotification,
      reserveVendorSlot,
      sendVendorRead,
      readBackNativeOAuthOrderManifest,
      loadCredential,
    },
  };
}

type Job = ReturnType<typeof setup>;
export const run = (job: Job, nomination: unknown = job.nomination) =>
  runJumiaWebNativeOAuthOrderPass(
    { nomination, signal: job.controller.signal },
    job.ports
  );

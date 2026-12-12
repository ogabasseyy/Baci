import { randomUUID } from 'node:crypto';
import type { Socket } from 'node:net';
import type { Client } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reserveJumiaRequestSlot } from './jumia-quota-client';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import type { JumiaStockLifecycleObservation } from './web-stock-issued-work';
import { createJumiaWebStockLifecycle } from './web-stock-lifecycle';
import {
  closeFixtureClients,
  connect,
  countFixtureQuotaSlots,
  fixture,
  socket,
} from './web-stock-lifecycle.pg.test-helpers';

vi.mock('@/env', () => ({}));
vi.mock('./jumia-quota-client', () => ({ reserveJumiaRequestSlot: vi.fn() }));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));

const send = vi.mocked(sendJumiaSingleHttpsAttempt);
const quota = vi.mocked(reserveJumiaRequestSlot);
type Lifecycle = ReturnType<typeof createJumiaWebStockLifecycle>;
type Dispatch = Parameters<Lifecycle['sendIssued']>[0];
type Ports = Parameters<typeof createJumiaWebStockLifecycle>[0];
type Seed = Dispatch & { outboundSid: string };
type Loss = 'admission' | 'acceptance' | null;
type Mode = 'oauth' | 'self_authorization';
async function harness(mode: Mode, withHistory = true) {
  const observer = await connect();
  // Leave room for the fixture's prior POST, next POST and reconciliation GET
  // in the four-slot window. Existing charges age out; never clear the bucket.
  await observer.query(
    "SELECT pg_sleep_until(min(admitted_at)+interval '1251 milliseconds') FROM (SELECT admitted_at FROM jumia_quota_private.slots ORDER BY admitted_at DESC LIMIT 2) recent HAVING count(*)=2"
  );
  await observer.query('SET plpgsql.check_asserts = on');
  await observer.query("SET synchronous_commit = 'on'");
  await observer.query(fixture);
  const {
    rows: [seed],
  } = await observer.query<{ value: Seed }>(
    'SELECT pg_temp.issue_stock_lifecycle_fixture($1) AS value',
    [mode]
  );
  if (!seed) throw new Error('Fixture issuance did not commit');
  let candidate = seed.value;
  if (withHistory) {
    // Separate native commits: applied stock 3, then exact issued stock 5.
    await observer.query('SELECT pg_temp.apply_stock_lifecycle_baseline($1)', [
      seed.value,
    ]);
    const { rows } = await observer.query<{ value: Seed }>(
      'SELECT pg_temp.issue_next_stock_lifecycle_fixture($1) AS value',
      [seed.value]
    );
    if (!rows[0]) throw new Error('Next fixture issuance did not commit');
    candidate = rows[0].value;
  }
  const { selected, observation, issued, outboundSid } = candidate;
  const request = { selected, observation, issued };
  const { batchId } = issued;
  const signal = new AbortController().signal;
  const feedId = randomUUID();
  const requestMethods: string[] = [];
  let active = 0;
  const durable = async () => {
    const {
      rows: [row],
    } = await observer.query(
      'SELECT b.state,b.feed_id,b.attempt_id,s.lease_id,m.stock,m.outcome FROM jumia_stock_private.batch b LEFT JOIN jumia_stock_private.settlement_receipt s ON s.batch_id=b.id LEFT JOIN jumia_stock_private.batch_member m ON m.batch_id=b.id WHERE b.id=$1',
      [batchId]
    );
    return row;
  };
  const make = (loss: Loss = null) => {
    const acquireSession: Ports['acquireSession'] = async () => {
      const owner = await connect();
      active++;
      let operation: Loss = null;
      return {
        getTransactionStatus: () => owner.getTransactionStatus(),
        dispose(disposition) {
          active--;
          if (disposition === 'reuse')
            return owner.getTransactionStatus() === 'I';
          // Test-only exclusive connection teardown: never pool a lost ACK.
          const { stream } = (
            owner as Client & { connection: { stream: Socket } }
          ).connection;
          void owner.end().catch(() => undefined);
          stream.destroy();
          return stream.destroyed;
        },
        async query(sql, values) {
          if (/\.commit_(automatic|source)_stock_attempt\(/u.test(sql))
            operation = 'admission';
          if (sql.includes('record_acceptance')) operation = 'acceptance';
          const result = await owner.query(sql, values);
          if (sql === 'COMMIT' && loss !== null && loss === operation)
            throw new Error(
              'Synthetic lost wire acknowledgment after native COMMIT'
            );
          return result;
        },
      };
    };
    return createJumiaWebStockLifecycle({
      acquireSession,
      async loadCredential({ scope }) {
        expect(active).toBe(0);
        return {
          scope,
          tokenExpiresAt: Date.now() + 60_000,
          accessToken: 'synthetic.owner.bearer',
        };
      },
    });
  };
  send.mockImplementation(async (url, init) => {
    expect(active).toBe(0);
    requestMethods.push(init.method ?? '');
    if (init.method === 'POST') {
      expect((await durable()).state).toBe('unknown');
      expect(url).toBe(
        'https://vendor-api-staging.jumia.com/feeds/products/stock'
      );
      expect(init.body).toBe(
        `{"products":[{"sellerSku":" Écran \\"XL\\" 新 ","id":"${outboundSid}","stock":${withHistory ? 5 : 3}}]}`
      );
      return Object.defineProperty(
        Response.json({ feedId }, { status: 201 }),
        'url',
        { value: url }
      );
    }
    expect(url).toBe(`https://vendor-api-staging.jumia.com/feeds/${feedId}`);
    expect((await durable()).feed_id).toBe(feedId);
    return Object.defineProperty(
      Response.json({
        feedSid: feedId,
        feedType: 'STOCK_UPDATE',
        status: 'COMPLETED',
        total: 1,
        completed: 1,
        failed: 0,
        feedItems: [
          {
            sellerSKU: ' Écran "XL" 新 ',
            productSid: outboundSid,
            status: 'COMPLETED',
          },
        ],
      }),
      'url',
      { value: url }
    );
  });
  quota.mockImplementation(async () => {
    expect(active).toBe(0);
    requestMethods.push('GET quota');
    // Only the signer/RPC outside this owner fixture is replaced. This still
    // commits a real additional slot from the shared SQL quota bucket.
    const { rows } = await observer.query<{ taken: boolean }>(
      'SELECT jumia_quota_private.take_slot($1,floor(extract(epoch FROM clock_timestamp())),floor(extract(epoch FROM clock_timestamp()))+15) AS taken',
      [randomUUID()]
    );
    return rows[0]?.taken ? { consume: () => true } : null;
  });
  const fresh = async () => {
    const { rows } = await observer.query<{
      value: JumiaStockLifecycleObservation;
    }>('SELECT pg_temp.seal_stock_lifecycle_observation($1) AS value', [
      selected.scope,
    ]);
    if (!rows[0]) throw new Error('Fixture missed the later observation');
    return rows[0].value;
  };
  return {
    make,
    request,
    fresh,
    observer,
    durable,
    feedId,
    signal,
    requestMethods,
    slots: () => countFixtureQuotaSlots(observer),
  };
}

describe.skipIf(!socket)(
  'stock lifecycle through native local PostgreSQL',
  () => {
    afterEach(async () => {
      send.mockReset();
      quota.mockReset();
      await closeFixtureClients();
    });

    it.each([
      'oauth',
      'self_authorization',
    ] as const)('commits and separately reconciles %s', async (mode) => {
      const f = await harness(mode);
      const before = await f.slots();
      const accepted = await f.make().sendIssued(f.request, f.signal);
      expect(accepted?.feedId).toBe(f.feedId);
      if (!accepted) throw new Error('No committed acceptance');
      expect(await f.durable()).toMatchObject({
        state: 'accepted',
        attempt_id: accepted.attemptId,
      });
      expect(await f.make().sendIssued(f.request, f.signal)).toBeNull();
      const input = {
        selected: f.request.selected,
        accepted,
        previousLeaseId: null,
      };
      expect(
        await f
          .make()
          .reconcileAccepted(
            { ...input, observation: f.request.observation },
            f.signal
          )
      ).toBe('held');
      const observation = await f.fresh();
      expect(
        await f.make().reconcileAccepted(
          {
            ...input,
            accepted: { ...accepted, feedId: randomUUID() },
            observation,
          },
          f.signal
        )
      ).toBe('held');
      expect(
        await f.make().reconcileAccepted(
          {
            ...input,
            selected: { ...input.selected, mappingId: randomUUID() },
            observation,
          },
          f.signal
        )
      ).toBe('held');
      expect(
        (
          await f.observer.query(
            'SELECT count(*)::int AS leases FROM jumia_stock_private.reconciliation_lease WHERE batch_id=$1',
            [accepted.batchId]
          )
        ).rows[0].leases
      ).toBe(0);
      expect(
        await f.make().reconcileAccepted({ ...input, observation }, f.signal)
      ).toBe('settled');
      expect(f.requestMethods).toEqual(['POST', 'GET quota', 'GET']);
      expect(await f.slots()).toBe(before + 2);
      expect(await f.durable()).toMatchObject({
        outcome: 'applied',
        stock: 5,
        lease_id: expect.any(String),
      });
    });

    it.each([
      'oauth',
      'self_authorization',
    ] as const)('holds missing applied history for %s with no POST or quota charge', async (mode) => {
      const f = await harness(mode, false);
      const before = await f.slots();
      expect(await f.make().sendIssued(f.request, f.signal)).toBeNull();
      expect(f.requestMethods).toEqual([]);
      expect(await f.slots()).toBe(before);
      expect(await f.durable()).toMatchObject({
        state: 'new',
        attempt_id: null,
        stock: null,
      });
    });

    it.each([
      ['admission', 'unknown', []],
      ['acceptance', 'accepted', ['POST']],
    ] as const)('never resends after losing the %s COMMIT acknowledgment', async (loss, state, methods) => {
      const f = await harness('self_authorization');
      expect(await f.make(loss).sendIssued(f.request, f.signal)).toBeNull();
      expect(await f.durable()).toMatchObject({ state });
      expect(await f.make().sendIssued(f.request, f.signal)).toBeNull();
      expect(f.requestMethods).toEqual(methods);
    });
  }
);

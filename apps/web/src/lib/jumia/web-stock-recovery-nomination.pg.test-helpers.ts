import { createHash, randomUUID } from 'node:crypto';
import type { Socket } from 'node:net';
import { Client } from 'pg';
import { expect, vi } from 'vitest';
import { reserveJumiaRequestSlot } from './jumia-quota-client';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import {
  ng,
  response,
  shop,
  stagingUrl,
} from './web-operational-shops-transport.test-helpers';
import type { JumiaStockDispatch } from './web-stock-issued-work';
import { fixture } from './web-stock-lifecycle.pg.test-helpers';
import { runJumiaWebStockRecoveryNomination } from './web-stock-recovery-nomination';

export const socket = process.env.JUMIA_STOCK_RECOVERY_TEST_SOCKET;
if (socket && !/^\/tmp\/stock-recovery-[a-zA-Z0-9_]+$/u.test(socket))
  throw new Error('Stock recovery requires the isolated fixture socket');

export const modes = ['oauth', 'self_authorization'] as const;
type Mode = (typeof modes)[number];
type Nomination = Parameters<typeof runJumiaWebStockRecoveryNomination>[0];
type Loss = 'admission' | 'acceptance' | 'settlement';
type Revocation = 'before-effects' | 'after-observation';
type Seed = JumiaStockDispatch & {
  outboundSid: string;
  lease: string;
  authority: string;
};
type Stored = {
  state: 'new' | 'unknown' | 'accepted';
  attempt_id: string | null;
  feed_id: string | null;
  quota_jti: string | null;
  dispatch_attempt: string | null;
  authority_id: string | null;
  wire_sha256: string | null;
  original_lease: string;
  proof_id: string;
  mapping_id: string | null;
  seller_sku: string | null;
  product_id: string | null;
  stock: number | null;
  outcome: string | null;
  settled_lease: string | null;
  settled_attempt: string | null;
  settled_feed: string | null;
  fresh_id: string | null;
  fresh_scope: Nomination['selected']['scope'] | null;
  fresh_after_acceptance: boolean | null;
  later_seals: number;
  reconciliations: number;
};

const observerClients = new Set<Client>();
async function connect() {
  if (!socket) throw new Error('Fixture socket unavailable');
  const owner = new Client({
    host: socket,
    port: 5432,
    user: 'postgres',
    database: 'postgres',
    ssl: false,
  });
  await owner.connect();
  const { rows } = await owner.query<{ valid: boolean }>(
    "SELECT inet_server_addr() IS NULL AND current_setting('cluster_name')='jumia-stock-recovery-fixture' AS valid"
  );
  if (rows[0]?.valid !== true) {
    await owner.end();
    throw new Error('Unexpected stock recovery fixture connection');
  }
  return owner;
}

export async function closeRecoveryFixture() {
  vi.mocked(sendJumiaSingleHttpsAttempt).mockReset();
  vi.mocked(reserveJumiaRequestSlot).mockReset();
  await Promise.allSettled([...observerClients].map((owner) => owner.end()));
  observerClients.clear();
}

async function seed(observer: Client, mode: Mode, baseline: boolean) {
  // Let short-window charges age out normally. Do not reset the quota bucket.
  await observer.query(
    "SELECT pg_sleep_until(max(admitted_at)+interval '1251 milliseconds') FROM jumia_quota_private.slots"
  );
  const prior = (
    await observer.query<{ value: Seed }>(
      'SELECT pg_temp.issue_stock_lifecycle_fixture($1) AS value',
      [mode]
    )
  ).rows[0]?.value;
  if (!prior) throw new Error('Missing committed seed');
  if (!baseline) return prior;
  await observer.query('SELECT pg_temp.apply_stock_lifecycle_baseline($1)', [
    prior,
  ]);
  const next = (
    await observer.query<{ value: Seed }>(
      'SELECT pg_temp.issue_next_stock_lifecycle_fixture($1) AS value',
      [prior]
    )
  ).rows[0]?.value;
  if (!next) throw new Error('Missing next committed seed');
  return next;
}

export async function recoveryFixture(mode: Mode, baseline = true) {
  const observer = await connect();
  observerClients.add(observer);
  await observer.query('SET plpgsql.check_asserts = on');
  await observer.query("SET synchronous_commit = 'on'");
  await observer.query(fixture);
  const candidate = await seed(observer, mode, baseline);
  const { selected, observation, issued, outboundSid } = candidate;
  const feedId = randomUUID();
  const wire = JSON.stringify({
    products: [{ sellerSku: selected.sellerSku, id: outboundSid, stock: 5 }],
  });
  const wireSha256 = createHash('sha256').update(wire).digest('hex');
  let active = 0;
  const effects: string[] = [];
  const readSlots: string[] = [];
  const stored = async (batchId = issued.batchId) => {
    const { rows } = await observer.query<Stored>(
      `SELECT b.state,b.attempt_id,b.feed_id,b.quota_jti,b.lease_id AS original_lease,b.proof_id,
         d.attempt_id AS dispatch_attempt,d.authority_id,encode(d.wire_sha256,'hex') AS wire_sha256,
         m.mapping_id,m.seller_sku,m.product_id,m.stock,m.outcome,s.lease_id AS settled_lease,
         s.attempt_id AS settled_attempt,s.feed_id AS settled_feed,r.observation_id AS fresh_id,r.scope AS fresh_scope,
         (o.evidence->>'observedAt')::bigint>floor(extract(epoch FROM b.accepted_at)*1000) AS fresh_after_acceptance,
         (SELECT count(*)::int FROM jumia_stock_private.reconciliation_lease WHERE batch_id=b.id) AS reconciliations,
         (SELECT count(*)::int FROM jumia_operational_private.observation
          WHERE merchant_id=b.merchant_id AND (evidence->>'observedAt')::bigint>floor(extract(epoch FROM b.accepted_at)*1000)) AS later_seals
       FROM jumia_stock_private.batch b
       LEFT JOIN jumia_stock_private.dispatch_receipt d ON d.batch_id=b.id
       LEFT JOIN jumia_stock_private.batch_member m ON m.batch_id=b.id
       LEFT JOIN jumia_stock_private.settlement_receipt s ON s.batch_id=b.id
       LEFT JOIN jumia_stock_private.reconciliation_scope r ON r.lease_id=s.lease_id
       LEFT JOIN jumia_operational_private.observation o ON o.id=r.observation_id
       WHERE b.id=$1`,
      [batchId]
    );
    if (!rows[0]) throw new Error('Fixture batch unavailable');
    return rows[0];
  };
  const slots = async () => {
    const { rows } = await observer.query<{ jti: string }>(
      'SELECT jti FROM jumia_quota_private.slots ORDER BY jti'
    );
    return rows.map(({ jti }) => jti);
  };
  const purgeSeals = async (ids: string[]) => {
    await observer.query(
      'SELECT pg_sleep_until(to_timestamp((max(permit_expires_ms)+1)/1000.0)) FROM jumia_operational_private.observation WHERE id=ANY($1::uuid[])',
      [ids]
    );
    const { rows } = await observer.query<{ id: string }>(
      'DELETE FROM jumia_operational_private.observation WHERE id=ANY($1::uuid[]) RETURNING id',
      [ids]
    );
    expect(rows.map(({ id }) => id).sort()).toEqual([...ids].sort());
  };

  vi.mocked(reserveJumiaRequestSlot).mockImplementation(async () => {
    expect(active).toBe(0);
    const id = randomUUID();
    const { rows } = await observer.query<{ taken: boolean }>(
      'SELECT jumia_quota_private.take_slot($1,floor(extract(epoch FROM clock_timestamp())),floor(extract(epoch FROM clock_timestamp()))+15) AS taken',
      [id]
    );
    if (!rows[0]?.taken) return null;
    readSlots.push(id);
    return {
      consume: vi.fn().mockReturnValueOnce(true).mockReturnValue(false),
    };
  });
  vi.mocked(sendJumiaSingleHttpsAttempt).mockImplementation(
    async (url, { method, body }) => {
      expect(active).toBe(0);
      if (method === 'POST') {
        effects.push('POST stock');
        expect(url).toBe(
          'https://vendor-api-staging.jumia.com/feeds/products/stock'
        );
        expect(body).toBe(wire);
        expect((await stored()).state).toBe('unknown');
        return response({ feedId }, { status: 201 }, url);
      }
      expect(method).toBe('GET');
      if (url === stagingUrl) {
        effects.push('GET shops');
        return response([shop(selected.scope.shopId, ng)], {}, url);
      }
      expect(url).toBe(`https://vendor-api-staging.jumia.com/feeds/${feedId}`);
      effects.push('GET feed');
      expect((await stored()).feed_id).toBe(feedId);
      return response(
        {
          feedSid: feedId,
          feedType: 'STOCK_UPDATE',
          status: 'COMPLETED',
          total: 1,
          completed: 1,
          failed: 0,
          feedItems: [
            {
              sellerSKU: selected.sellerSku,
              productSid: outboundSid,
              status: 'COMPLETED',
            },
          ],
        },
        {},
        url
      );
    }
  );
  const tick = (selection = selected, loss?: Loss, revoke?: Revocation) => {
    let current = revoke !== 'before-effects';
    const revokeNomination = () => {
      current = false;
    };
    const acquireSession: Nomination['acquireSession'] = async () => {
      const owner = await connect();
      active += 1;
      let operation: Loss | undefined;
      return {
        getTransactionStatus: () => owner.getTransactionStatus(),
        dispose(disposition) {
          active -= 1;
          if (disposition === 'reuse' && owner.getTransactionStatus() === 'I') {
            void owner.end().catch(() => undefined);
            return true;
          }
          const { stream } = (
            owner as Client & { connection: { stream: Socket } }
          ).connection;
          void owner.end().catch(() => undefined);
          stream.destroy();
          return stream.destroyed;
        },
        async query(sql, values) {
          if (sql.includes('.commit_automatic_stock_attempt('))
            operation = 'admission';
          if (sql.includes('.record_acceptance(')) operation = 'acceptance';
          if (sql.includes('.settle_authorized_feed('))
            operation = 'settlement';
          const result = await owner.query(sql, values);
          if (sql === 'COMMIT' && loss && loss === operation)
            throw new Error('Synthetic loss after confirmed native COMMIT');
          return result;
        },
      };
    };
    const credential = (scope: Nomination['selected']['scope']) => {
      expect(active).toBe(0);
      expect(scope).toEqual(selected.scope);
      return Promise.resolve({
        scope,
        tokenExpiresAt: Date.now() + 60_000,
        accessToken: 'synthetic.stock.fixture.bearer',
      });
    };
    return runJumiaWebStockRecoveryNomination({
      selected: selection,
      signal: new AbortController().signal,
      acquireSession,
      isCurrent(scope) {
        expect(scope).toEqual(selected.scope);
        return current;
      },
      loadObservationCredential: ({ scope }, observationSignal) => {
        // On successful observation this private signal closes after its last
        // currency check and before the coordinator receives the sealed data.
        if (revoke === 'after-observation')
          observationSignal.addEventListener('abort', revokeNomination, {
            once: true,
          });
        return credential(scope);
      },
      loadStockCredential: ({ scope }) => credential(scope),
    });
  };
  return {
    candidate,
    feedId,
    observation,
    selected,
    wireSha256,
    effects,
    readSlots,
    stored,
    slots,
    purgeSeals,
    tick,
    nextSeed: () => seed(observer, mode, true),
  };
}

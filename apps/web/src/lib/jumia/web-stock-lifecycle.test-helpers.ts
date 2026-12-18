import { expect, vi } from 'vitest';
import { reserveJumiaRequestSlot } from './jumia-quota-client';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import { createJumiaWebStockLifecycle } from './web-stock-lifecycle';
import {
  attemptId,
  authorityId,
  batchId,
  feedId,
  leaseId,
  mockJob,
  productsBody,
  proofId,
} from './web-stock-post-transport.test-helpers';

export const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const marketplace = { marketplaceKey: 'jumia-ng', countryCode: 'NG' };
const laterLease = id(22);
export const wire = vi.mocked(sendJumiaSingleHttpsAttempt);
export const quota = vi.mocked(reserveJumiaRequestSlot);
export const now = 1_800_000_000_000;
type Options = {
  projection?: Record<string, unknown>;
  acceptance?: unknown;
  admission?: 'lose_ack' | 'refuse_release' | 'missing_history';
  loseAcceptanceAck?: boolean;
  crossedFeed?: boolean;
  onBoundary?: (
    stage: 'projection' | 'credential' | 'admission' | 'POST'
  ) => void;
};
export function fixture(
  mode: 'oauth' | 'self_authorization',
  options: Options = {}
) {
  vi.spyOn(Date, 'now').mockReturnValue(now);
  vi.spyOn(performance, 'now').mockReturnValue(0);
  const { work } = mockJob(mode);
  const [firstMember] = work.mappings;
  if (!firstMember) throw new Error('Missing synthetic mapping');
  const { marketplaceKey: _, ...base } = work.scope;
  const scope =
    mode === 'oauth'
      ? ({ ...base, connectionType: mode, familyId: authorityId } as const)
      : ({
          ...base,
          ...marketplace,
          connectionType: mode,
          authorizationId: authorityId,
        } as const);
  const selected = {
    scope,
    marketplace,
    mappingId: firstMember.mappingId,
    sellerSku: firstMember.sellerSku,
  };
  const observation = {
    leaseId: id(20),
    scope,
    shopId: scope.shopId,
    orderCountries: ['NG'] as const,
    stockMarketplace: marketplace,
    observedAt: now - 10,
    expiresAt: now + 9_000,
  };
  const later = {
    ...observation,
    leaseId: id(21),
    observedAt: now + 5,
    expiresAt: now + 9_010,
  };
  const issued = {
    status: 'issued' as const,
    batchId,
    proofId,
    proofExpiresAt: now + 8_000,
  };
  const projection = {
    state: 'new',
    batchId,
    proofId,
    leaseId,
    authorityId,
    scope: work.scope,
    proofExpiresAt: issued.proofExpiresAt,
    expiresAt: issued.proofExpiresAt + 30_000,
    mappings: work.mappings,
    ...options.projection,
  };
  const acceptedWork = {
    state: 'accepted',
    batchId,
    leaseId: laterLease,
    attemptId,
    feedId: options.crossedFeed ? id(99) : feedId,
    scope: work.scope,
    expiresAt: later.expiresAt,
    mappings: work.mappings,
  };
  const events: string[] = [];
  const admissionStatements: string[] = [];
  let active = 0;
  let database: 'new' | 'unknown' | 'accepted' | 'settled' = 'new';
  const acquireSession = vi.fn(() => {
    active += 1;
    let state: 'I' | 'T' = 'I';
    let write: typeof database | undefined;
    return Promise.resolve({
      getTransactionStatus: () => state,
      dispose(disposition: 'reuse' | 'discard') {
        events.push(disposition);
        active -= 1;
        return write !== 'unknown' || options.admission !== 'refuse_release';
      },
      async query(text: string, values: unknown[] = []) {
        await Promise.resolve(); // Mock ReadyForQuery arrives asynchronously.
        if (text.startsWith('BEGIN')) {
          state = 'T';
          return { command: 'BEGIN', rows: [] };
        }
        if (text.startsWith('SET ')) return { command: 'SET', rows: [] };
        if (text === 'SHOW fsync')
          return { command: 'SHOW', rows: [{ fsync: 'on' }] };
        if (text === 'COMMIT') {
          state = 'I';
          if (write) database = write;
          if (write === 'unknown') options.onBoundary?.('admission');
          if (
            (write === 'unknown' && options.admission === 'lose_ack') ||
            (write === 'accepted' && options.loseAcceptanceAck)
          )
            throw new Error('synthetic lost acknowledgement');
          return { command: 'COMMIT', rows: [] };
        }
        if (text === 'ROLLBACK') {
          state = 'I';
          return { command: 'ROLLBACK', rows: [] };
        }
        const row = (value: unknown) => ({
          command: 'SELECT',
          rows: [{ result: value }],
        });
        if (text.includes('load_issued_stock_work')) {
          options.onBoundary?.('projection');
          expect(values.slice(0, 4)).toEqual([
            batchId,
            proofId,
            observation.leaseId,
            selected.mappingId,
          ]);
          expect(JSON.parse(String(values[4]))).toEqual(scope);
          return row(database === 'new' ? projection : null);
        }
        if (/\.commit_(automatic|source)_stock_attempt\(/u.test(text)) {
          admissionStatements.push(text);
          if (
            database !== 'new' ||
            (text.includes('commit_automatic_stock_attempt') &&
              options.admission === 'missing_history')
          )
            return { command: 'SELECT', rows: [{ receipt: null }] };
          const [b, l, proof, authority, permitId, , , wireSha256] = values;
          expect([b, l, proof, authority]).toEqual([
            batchId,
            leaseId,
            proofId,
            authorityId,
          ]);
          write = 'unknown';
          const receipt = {
            status: 'provisional',
            batchId,
            leaseId,
            proofId,
            authorityId,
            permitId,
            wireSha256,
            attemptId,
          };
          return { command: 'SELECT', rows: [{ receipt }] };
        }
        if (text.includes('record_acceptance')) {
          expect(database).toBe('unknown');
          expect(values).toEqual([batchId, leaseId, attemptId, feedId]);
          const reply = Object.hasOwn(options, 'acceptance')
            ? options.acceptance
            : true;
          if (reply === true) write = 'accepted';
          return row(reply);
        }
        if (text.includes('open_issued_feed_reconciliation')) {
          expect(database).toBe('accepted');
          expect(values.slice(0, 6)).toEqual([
            batchId,
            attemptId,
            feedId,
            selected.mappingId,
            selected.sellerSku,
            later.leaseId,
          ]);
          expect(JSON.parse(String(values[6]))).toEqual(scope);
          expect(values[7]).toBeNull();
          return row(laterLease);
        }
        if (text.includes('load_feed_reconciliation')) {
          expect(values).toEqual([laterLease]);
          return row(acceptedWork);
        }
        if (text.includes('settle_authorized_feed')) {
          expect(values).toEqual([
            batchId,
            laterLease,
            attemptId,
            feedId,
            JSON.stringify([
              {
                mappingId: firstMember.mappingId,
                sellerSku: firstMember.sellerSku,
                productId: firstMember.id,
                stock: 0,
                outcome: 'applied',
              },
            ]),
          ]);
          write = 'settled';
          return row(true);
        }
        throw new Error('unexpected database operation');
      },
    });
  });
  const loadCredential = vi.fn(() => {
    expect(active).toBe(0);
    options.onBoundary?.('credential');
    return Promise.resolve({
      scope,
      accessToken: 'synthetic.bearer',
      tokenExpiresAt: now + 60_000,
    });
  });
  wire.mockImplementation(async (url, init) => {
    await Promise.resolve();
    expect(active).toBe(0);
    events.push(init.method ?? '');
    if (init.method === 'POST') {
      options.onBoundary?.('POST');
      expect(database).toBe('unknown');
      expect(url).toBe(
        'https://vendor-api-staging.jumia.com/feeds/products/stock'
      );
      expect(init.body).toBe(productsBody);
      return Object.defineProperty(
        Response.json({ feedId }, { status: 201 }),
        'url',
        { value: url }
      );
    }
    expect(database).toBe('accepted');
    expect(url).toBe(`https://vendor-api-staging.jumia.com/feeds/${feedId}`);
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
            sellerSKU: firstMember.sellerSku,
            productSid: firstMember.id,
            status: 'COMPLETED',
          },
        ],
      }),
      'url',
      { value: url }
    );
  });
  quota.mockResolvedValue({
    consume() {
      expect(active).toBe(0);
      events.push('GET quota');
      return true;
    },
  });
  return {
    make: () =>
      createJumiaWebStockLifecycle({ acquireSession, loadCredential }),
    selected,
    observation,
    issued,
    later,
    events,
    admissionStatements,
    loadCredential,
    state: () => database,
  };
}

import { expect, it, vi } from 'vitest';
import { item, order } from './order-sync.test-helpers';
import {
  buildJumiaCanonicalFields,
  buildJumiaImportItemFields,
} from './order-sync-import-fields';
import { buildJumiaProviderCacheFrame } from './order-sync-mappers';
import { createJumiaWebOrderCommitExecutor } from './web-order-commit-executor';
import type { ExecuteJumiaOrderSql } from './web-order-durable-ports';

const lease = '00000000-0000-4000-8000-000000000001';
const upper = '2026-04-25T08:05:00Z';
const listingFingerprint = `v1:sha256:${'a'.repeat(64)}`;
const window = {
  leaseId: lease,
  credentialVersion: '1',
  scope: {
    merchantId: '00000000-0000-4000-8000-000000000002',
    integrationId: '00000000-0000-4000-8000-000000000003',
    shopId: item.shopId,
    countryCode: 'NG',
    marketplaceKey: 'market-ng',
    authorizationId: '00000000-0000-4000-8000-000000000004',
    environment: 'staging' as const,
  },
  priorCursor: '2026-04-25T08:00:00Z',
  updatedAfter: '2026-04-25T07:50:00Z',
  updatedBefore: upper,
  members: [
    {
      orderId: order.id,
      updatedAt: order.updatedAt,
      listingFingerprint,
      totalItems: 1,
    },
  ],
};
const canonical = {
  canonicalId: '00000000-0000-4000-8000-000000000005',
  jumiaOrderId: order.id,
};
const projection = buildJumiaCanonicalFields(order, [item]);
const lines = buildJumiaImportItemFields([item]);
const frame = buildJumiaProviderCacheFrame(order, [item]);
const begin = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const durability = "SET LOCAL synchronous_commit = 'on'";
const attestSql =
  'SELECT jumia_order_private.attest_work_window(p_request => $1::jsonb) AS result';
const importSql =
  'SELECT jumia_order_private.import_work_member_with_cache(p_lease => $1::uuid,p_order => $2::text,p_listing => $3::text,p_projection => $4::jsonb,p_items => $5::jsonb,p_cache_frame => $6::jsonb) AS result';
const sampleSql =
  'SELECT jumia_order_private.verify_completed_work_member_sample(p_lease => $1::uuid,p_order => $2::text,p_listing => $3::text,p_projection => $4::jsonb,p_items => $5::jsonb,p_cache_frame => $6::jsonb) AS result';
const sampleValues = [
  lease,
  order.id,
  listingFingerprint,
  JSON.stringify(projection),
  JSON.stringify(lines),
  JSON.stringify(frame),
];
const finishSql =
  'SELECT jumia_order_private.finish_work_window(p_lease => $1::uuid,p_upper => $2::timestamptz) AS result';
const result = (command: string, rows: unknown[] = []) => ({ command, rows });
type WireStatus = 'I' | 'T' | 'E' | null;

function setup(initial: WireStatus = 'I') {
  let state = initial;
  const getTransactionStatus = vi.fn(() => state);
  const query =
    vi.fn<
      (sql: string, values?: unknown[]) => Promise<ReturnType<typeof result>>
    >();
  const dispose = vi.fn<(use: 'reuse' | 'discard') => void>();
  const session = { query, dispose, getTransactionStatus };
  const acquire = vi.fn(async (_signal: AbortSignal) => session);
  const controller = new AbortController();
  const execute = createJumiaWebOrderCommitExecutor(acquire);
  const reply = (command: string, nextState: WireStatus, rows?: unknown[]) =>
    query.mockImplementationOnce(async () => {
      state = nextState;
      return result(command, rows);
    });
  return {
    acquire,
    controller,
    dispose,
    execute,
    getTransactionStatus,
    query,
    reply,
    session,
    setState: (next: WireStatus) => {
      state = next;
    },
    start: (fsync: 'on' | 'off' = 'on') => {
      reply('BEGIN', 'T');
      reply('SET', 'T');
      reply('SHOW', 'T', [{ fsync }]);
    },
    finish: () =>
      execute(
        'finish_work_window',
        { p_lease: lease, p_upper: upper },
        controller.signal
      ),
  };
}

const importArgs = {
  p_lease: lease,
  p_order: order.id,
  p_listing: listingFingerprint,
  p_projection: projection,
  p_items: lines,
  p_cache_frame: frame,
};
it('does not issue work when PostgreSQL reports fsync off', async () => {
  const job = setup();
  job.start('off');
  await expect(job.finish()).rejects.toThrow('unconfirmed');
  expect(job.query.mock.calls).toEqual([[begin], [durability], ['SHOW fsync']]);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});
it.each([
  [
    ['attest_work_window', { p_request: window }],
    attestSql,
    [JSON.stringify(window)],
    { ...window, status: 'ready' },
  ],
  [
    ['import_work_member_with_cache', importArgs],
    importSql,
    sampleValues,
    canonical,
  ],
  [
    ['verify_completed_work_member_sample', importArgs],
    sampleSql,
    sampleValues,
    true,
  ],
  [
    ['finish_work_window', { p_lease: lease, p_upper: upper }],
    finishSql,
    [lease, upper],
    true,
  ],
] as const)('sends fixed named SQL and emits the scalar only after COMMIT for %j', async (call, sql, values, value) => {
  const job = setup();
  job.start();
  job.reply('SELECT', 'T', [{ result: value }]);
  const pending = Promise.withResolvers<ReturnType<typeof result>>();
  const commitSent = Promise.withResolvers<void>();
  job.query.mockImplementationOnce(() => {
    commitSent.resolve();
    return pending.promise;
  });
  const waiting = job.execute(...call, job.controller.signal);
  const settled = vi.fn();
  void waiting.then(settled);
  await commitSent.promise;
  expect(job.acquire).toHaveBeenCalledExactlyOnceWith(job.controller.signal);
  expect(job.query.mock.calls).toEqual([
    [begin],
    [durability],
    ['SHOW fsync'],
    [sql, values],
    ['COMMIT'],
  ]);
  expect(settled).not.toHaveBeenCalled();
  expect(job.dispose).not.toHaveBeenCalled();
  job.setState('I');
  pending.resolve(result('COMMIT'));
  expect(await waiting).toEqual(value);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
});

it.each([
  [['attest_work_window', { p_request: window }], null],
  [['import_work_member_with_cache', importArgs], null],
  [['verify_completed_work_member_sample', importArgs], false],
  [['finish_work_window', { p_lease: lease, p_upper: upper }], false],
] as const)('commits a correctly typed held result for %j', async (call, value) => {
  const job = setup();
  job.start();
  job.reply('SELECT', 'T', [{ result: value }]);
  job.reply('COMMIT', 'I');
  expect(await job.execute(...call, job.controller.signal)).toBe(value);
  expect(job.query.mock.calls.at(-1)).toEqual(['COMMIT']);
  expect(job.query).toHaveBeenCalledTimes(5);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
});

it.each([
  'T',
  'E',
  null,
] as const)('refuses inherited transaction status %s before any SQL', async (state) => {
  const job = setup(state);
  await expect(job.finish()).rejects.toThrow(
    'Jumia order transaction unconfirmed'
  );
  expect(job.acquire).toHaveBeenCalledOnce();
  expect(job.query).not.toHaveBeenCalled();
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it.each([
  ['SQL type mismatch', 'SELECT', 'T', [{ result: 'true' }]],
  ['no row', 'SELECT', 'T', []],
  ['multiple rows', 'SELECT', 'T', [{ result: true }, { result: true }]],
  ['foreign row keys', 'SELECT', 'T', [{ result: true, value: true }]],
  ['wrong tag', 'UPDATE', 'T', [{ result: true }]],
  ['transaction lost', 'SELECT', 'I', [{ result: true }]],
] as const)('throws and destroys without committing %s', async (_label, tag, state, rows) => {
  const job = setup();
  job.start();
  job.reply(tag, state, [...rows]);
  await expect(job.finish()).rejects.toThrow(
    'Jumia order transaction unconfirmed'
  );
  expect(job.query.mock.calls.map(([sql]) => sql)).toEqual([
    begin,
    durability,
    'SHOW fsync',
    finishSql,
  ]);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it.each([
  'lost response',
  'ROLLBACK',
  'wrong commit state',
  'extra commit rows',
])('never exposes or retries a provisional result after %s', async (kind) => {
  const job = setup();
  job.start();
  job.reply('SELECT', 'T', [{ result: canonical }]);
  if (kind === 'lost response')
    job.query.mockRejectedValueOnce(Error('synthetic private response'));
  else
    job.reply(
      kind === 'ROLLBACK' ? 'ROLLBACK' : 'COMMIT',
      kind === 'wrong commit state' ? 'T' : 'I',
      kind === 'extra commit rows' ? [{}] : []
    );
  await expect(
    job.execute(
      'import_work_member_with_cache',
      importArgs,
      job.controller.signal
    )
  ).rejects.toThrow(/^Jumia order transaction unconfirmed$/);
  expect(job.query.mock.calls.map(([sql]) => sql)).toEqual([
    begin,
    durability,
    'SHOW fsync',
    importSql,
    'COMMIT',
  ]);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it('tears down a late acquisition and removes the abort listener without issuing SQL', async () => {
  const job = setup();
  const pending = Promise.withResolvers<typeof job.session>();
  job.acquire.mockReturnValueOnce(pending.promise);
  const remove = vi.spyOn(job.controller.signal, 'removeEventListener');
  const waiting = job.finish();
  job.controller.abort();
  await expect(waiting).rejects.toThrow('Jumia order transaction unconfirmed');
  expect(job.dispose).not.toHaveBeenCalled();
  pending.resolve(job.session);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(job.query).not.toHaveBeenCalled();
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
  expect(remove).toHaveBeenCalledExactlyOnceWith('abort', expect.any(Function));
});

it.each([
  'select',
  'commit',
] as const)('discards on cancellation without waiting for a noncooperative %s', async (phase) => {
  const job = setup();
  job.start();
  if (phase === 'commit') job.reply('SELECT', 'T', [{ result: true }]);
  const pending = Promise.withResolvers<ReturnType<typeof result>>();
  const started = Promise.withResolvers<void>();
  job.query.mockImplementationOnce(() => {
    started.resolve();
    return pending.promise;
  });
  const waiting = job.finish();
  await started.promise;
  job.controller.abort();
  await expect(waiting).rejects.toThrow('Jumia order transaction unconfirmed');
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
  if (phase === 'select') pending.reject(Error('late synthetic failure'));
  else pending.resolve(result('COMMIT'));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(job.query).toHaveBeenCalledTimes(phase === 'select' ? 4 : 5);
  expect(job.acquire).toHaveBeenCalledOnce();
  expect(job.dispose).toHaveBeenCalledTimes(1);
});

it('does not acquire a session for pre-cancelled or unsupported calls', async () => {
  const job = setup();
  job.controller.abort();
  await expect(job.finish()).rejects.toThrow(
    'Jumia order transaction unconfirmed'
  );
  const unsupported = job.execute as unknown as (
    ...call: [string, object, AbortSignal]
  ) => ReturnType<ExecuteJumiaOrderSql>;
  await expect(
    unsupported('select-anything', {}, new AbortController().signal)
  ).rejects.toThrow('Jumia order transaction unconfirmed');
  expect(job.acquire).not.toHaveBeenCalled();
});

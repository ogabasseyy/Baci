import { expect, it, vi } from 'vitest';
import { createJumiaWebStockTargetIssuanceExecutor } from './web-stock-target-issuance-executor';
import type { JumiaStockTargetIssuanceStore } from './web-stock-target-issuance-store';

const id = (n: number) =>
  `34700000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const market = { marketplaceKey: 'jumia-ng', countryCode: 'NG' };
const scope = {
  environment: 'staging',
  merchantId: id(1),
  integrationId: id(2),
  shopId: id(3),
  grantRevision: '1',
  connectionType: 'oauth',
  familyId: id(4),
} as const;
const openArgs = { p_observation: id(5), p_scope: scope, p_mapping: id(6) };
const permit = {
  purpose: 'stock-target-read',
  lookupId: id(7),
  observationId: openArgs.p_observation,
  sellerSku: ' Écran/L+新 ',
  scope,
  marketplace: market,
  expiresAt: 5000,
};
const evidence = {
  kind: 'stock-target-read-correlation' as const,
  lookupId: permit.lookupId,
  observationId: permit.observationId,
  scope,
  sellerSku: permit.sellerSku,
  marketplace: market,
  productSetSid: id(8),
  variationSid: id(9),
  observedAt: 1000,
  expiresAt: 4000,
};
const receipt = { status: 'provisional', batchId: id(10), proofId: id(11) };
const begin = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const durability = "SET LOCAL synchronous_commit = 'on'";
const showFsync = 'SHOW fsync';
const fsyncOn = [{ fsync: 'on' }];
const openSql =
  'SELECT jumia_stock_private.open_stock_target_lookup(p_observation => $1::uuid,p_scope => $2::jsonb,p_mapping => $3::uuid) AS result';
const issueSql =
  'SELECT jumia_stock_private.issue_stock_target_batch(p_evidence => $1::jsonb) AS result';
const result = (command: string, rows: readonly unknown[] = []) => ({
  command,
  rows,
});
type State = 'I' | 'T' | 'E' | null;
const error = /^Jumia stock target issuance transaction unconfirmed$/;

function setup(initial: State = 'I') {
  let state = initial;
  const query =
    vi.fn<
      (sql: string, values?: unknown[]) => Promise<ReturnType<typeof result>>
    >();
  const dispose = vi.fn<(use: 'reuse' | 'discard') => void>();
  const session = { query, dispose, getTransactionStatus: () => state };
  const acquire = vi.fn(async (_signal: AbortSignal) => session);
  const controller = new AbortController();
  const executor: JumiaStockTargetIssuanceStore =
    createJumiaWebStockTargetIssuanceExecutor(acquire);
  const reply = (tag: string, next: State, rows?: readonly unknown[]) =>
    query.mockImplementationOnce(async () => {
      state = next;
      return result(tag, rows);
    });
  return {
    acquire,
    controller,
    dispose,
    query,
    reply,
    session,
    setState: (next: State) => {
      state = next;
    },
    start: (confirmFsync = true) => {
      reply('BEGIN', 'T');
      reply('SET', 'T');
      if (confirmFsync) reply('SHOW', 'T', fsyncOn);
    },
    open: () => executor.open_stock_target_lookup(openArgs, controller.signal),
    issue: (p_evidence = evidence) =>
      executor.issue_stock_target_batch({ p_evidence }, controller.signal),
  };
}

it.each([
  ['open', openSql, [id(5), JSON.stringify(scope), id(6)], permit],
  ['issue', issueSql, [JSON.stringify(evidence)], receipt],
] as const)('only exposes the fixed %s scalar after COMMIT ReadyForQuery', async (operation, sql, values, value) => {
  const job = setup();
  job.start();
  job.reply('SELECT', 'T', [{ result: value }]);
  const ack = Promise.withResolvers<ReturnType<typeof result>>();
  const commitSent = Promise.withResolvers<void>();
  job.query.mockImplementationOnce(() => {
    commitSent.resolve();
    return ack.promise;
  });
  const outcome = job[operation]();
  const settled = vi.fn();
  void outcome.then(settled);
  await commitSent.promise;
  expect(job.acquire).toHaveBeenCalledExactlyOnceWith(job.controller.signal);
  expect(job.query.mock.calls).toEqual([
    [begin],
    [durability],
    [showFsync],
    [sql, values],
    ['COMMIT'],
  ]);
  expect(settled).not.toHaveBeenCalled();
  expect(job.dispose).not.toHaveBeenCalled();
  job.setState('I');
  ack.resolve(result('COMMIT'));
  await expect(outcome).resolves.toEqual({ status: 'committed', value });
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
});

it.each([
  'open',
  'issue',
] as const)('commits a known SQL NULL for %s', async (operation) => {
  const job = setup();
  job.start();
  job.reply('SELECT', 'T', [{ result: null }]);
  job.reply('COMMIT', 'I');
  await expect(job[operation]()).resolves.toEqual({
    status: 'committed',
    value: null,
  });
  expect(job.query.mock.calls.at(-1)).toEqual(['COMMIT']);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
});

it.each([
  'T',
  'E',
  null,
] as const)('discards an inherited %s session before any SQL', async (status) => {
  const job = setup(status);
  await expect(job.open()).rejects.toThrow(error);
  expect(job.query).not.toHaveBeenCalled();
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it.each([
  ['off', [{ fsync: 'off' }]],
  ['malformed', [{ fsync: true }]],
  ['late', [{ fsync: 'on' }]],
] as const)('never opens a lookup with %s fsync evidence', async (kind, rows) => {
  const job = setup();
  job.start(false);
  const show = Promise.withResolvers<ReturnType<typeof result>>();
  const nextSql = Promise.withResolvers<string>();
  job.query.mockImplementationOnce(async (sql) => {
    nextSql.resolve(sql);
    if (sql !== showFsync) return result('SELECT', [{ result: permit }]);
    return kind === 'late' ? show.promise : result('SHOW', rows);
  });
  job.reply('COMMIT', 'I');
  const opening = job.open();
  const sql = await nextSql.promise;
  if (kind === 'late' && sql === showFsync) job.controller.abort();
  await expect(opening).rejects.toThrow(error);
  show.resolve(result('SHOW', rows));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(job.query.mock.calls).toEqual([[begin], [durability], [showFsync]]);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

const selected = { result: receipt };
const accessor = Object.create(null, { result: { get: () => receipt } });
const fsyncAccessor = Object.create(null, { fsync: { get: () => 'on' } });
it.each([
  ['BEGIN rows', 1, 'BEGIN', 'T', [{}]],
  ['BEGIN status', 1, 'BEGIN', 'I', []],
  ['durability tag', 2, 'RESET', 'T', []],
  ['durability status', 2, 'SET', 'E', []],
  ['fsync tag', 3, 'SELECT', 'T', fsyncOn],
  ['fsync status', 3, 'SHOW', 'I', fsyncOn],
  ['fsync extra fields', 3, 'SHOW', 'T', [{ fsync: 'on', extra: true }]],
  ['fsync extra row', 3, 'SHOW', 'T', [...fsyncOn, ...fsyncOn]],
  ['fsync accessor', 3, 'SHOW', 'T', [fsyncAccessor]],
  ['SELECT status', 4, 'SELECT', 'I', [selected]],
  ['wrong SELECT tag', 4, 'UPDATE', 'T', [selected]],
  ['missing scalar', 4, 'SELECT', 'T', []],
  ['extra row', 4, 'SELECT', 'T', [selected, selected]],
  ['extra field', 4, 'SELECT', 'T', [{ ...selected, extra: true }]],
  ['accessor field', 4, 'SELECT', 'T', [accessor]],
  ['nonobject scalar', 4, 'SELECT', 'T', [{ result: true }]],
  ['array scalar', 4, 'SELECT', 'T', [{ result: [receipt] }]],
] as const)('never commits when %s cannot establish the exact result', async (_label, steps, tag, status, rows) => {
  const job = setup();
  if (steps > 1) job.reply('BEGIN', 'T');
  if (steps > 2) job.reply('SET', 'T');
  if (steps > 3) job.reply('SHOW', 'T', fsyncOn);
  job.reply(tag, status, rows);
  await expect(job.issue()).rejects.toThrow(error);
  expect(job.query.mock.calls.map(([sql]) => sql)).toEqual(
    [begin, durability, showFsync, issueSql].slice(0, steps)
  );
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it.each([
  'lost response',
  'ROLLBACK',
  'nonidle',
  'rows',
] as const)('does not expose, retry or read back work after ambiguous COMMIT: %s', async (kind) => {
  const job = setup();
  job.start();
  job.reply('SELECT', 'T', [{ result: receipt }]);
  if (kind === 'lost response')
    job.query.mockRejectedValueOnce(Error('private provider-like data'));
  else
    job.reply(
      kind === 'ROLLBACK' ? 'ROLLBACK' : 'COMMIT',
      kind === 'nonidle' ? 'T' : 'I',
      kind === 'rows' ? [{}] : []
    );
  await expect(job.issue()).rejects.toThrow(error);
  expect(job.acquire).toHaveBeenCalledOnce();
  expect(job.query.mock.calls.map(([sql]) => sql)).toEqual([
    begin,
    durability,
    showFsync,
    issueSql,
    'COMMIT',
  ]);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it('destroys a late acquisition and never issues SQL, or acquires when already cancelled', async () => {
  const job = setup();
  const pending = Promise.withResolvers<typeof job.session>();
  job.acquire.mockReturnValueOnce(pending.promise);
  const waiting = job.open();
  job.controller.abort();
  await expect(waiting).rejects.toThrow(error);
  await expect(job.issue()).rejects.toThrow(error);
  pending.resolve(job.session);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(job.acquire).toHaveBeenCalledOnce();
  expect(job.query).not.toHaveBeenCalled();
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it.each([
  'SELECT',
  'COMMIT',
] as const)('physically discards without waiting for a noncooperative %s', async (phase) => {
  const job = setup();
  job.start();
  if (phase === 'COMMIT') job.reply('SELECT', 'T', [{ result: receipt }]);
  const pending = Promise.withResolvers<ReturnType<typeof result>>();
  const sent = Promise.withResolvers<void>();
  job.query.mockImplementationOnce(() => {
    sent.resolve();
    return pending.promise;
  });
  const waiting = job.issue();
  await sent.promise;
  job.controller.abort();
  await expect(waiting).rejects.toThrow(error);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
  if (phase === 'SELECT') pending.reject(Error('late synthetic failure'));
  else pending.resolve(result('COMMIT'));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(job.query).toHaveBeenCalledTimes(phase === 'SELECT' ? 4 : 5);
  expect(job.dispose).toHaveBeenCalledTimes(1);
});

it('snapshots JSON before acquisition and never interpolates seller SKU bytes', async () => {
  const job = setup();
  job.start();
  job.reply('SELECT', 'T', [{ result: null }]);
  job.reply('COMMIT', 'I');
  const pending = Promise.withResolvers<typeof job.session>();
  job.acquire.mockReturnValueOnce(pending.promise);
  const snapshot = { ...evidence, sellerSku: "sku');--" };
  const serialized = JSON.stringify(snapshot);
  const outcome = job.issue(snapshot);
  snapshot.sellerSku = 'changed after queueing';
  pending.resolve(job.session);
  await outcome;
  expect(job.query.mock.calls[3]).toEqual([issueSql, [serialized]]);
});

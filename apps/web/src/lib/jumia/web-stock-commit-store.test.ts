import { afterEach, expect, it, vi } from 'vitest';
import { createJumiaWebStockCommitStore } from './web-stock-commit-store';

const frame = Object.freeze({
  batchId: '00000000-0000-4000-8000-000000000001',
  leaseId: '00000000-0000-4000-8000-000000000002',
  proofId: '00000000-0000-4000-8000-000000000003',
  authorityId: '00000000-0000-4000-8000-000000000004',
  permitId: '00000000-0000-4000-8000-000000000005',
  wireSha256: 'a'.repeat(64),
});
const provisional = Object.freeze({
  ...frame,
  attemptId: '00000000-0000-4000-8000-000000000006',
  status: 'provisional',
});
const begin = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const enforceDurability = "SET LOCAL synchronous_commit = 'on'";
const select =
  'SELECT jumia_stock_private.commit_source_stock_attempt($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::numeric,$7::numeric,$8::text) AS receipt';
const result = (command: string, rows: unknown[] = []) => ({ command, rows });

function setup(queueDurability = true) {
  vi.spyOn(Date, 'now').mockReturnValue(1_790_000_000_999);
  const query =
    vi.fn<
      (sql: string, values?: unknown[]) => Promise<ReturnType<typeof result>>
    >();
  query.mockResolvedValueOnce(result('BEGIN'));
  if (queueDurability) query.mockResolvedValueOnce(result('SET'));
  const dispose = vi.fn<(mode: 'reuse' | 'discard') => void>();
  const acquire = vi.fn(async (_signal: AbortSignal) => ({ query, dispose }));
  const caller = new AbortController();
  const { commitExactFrame } = createJumiaWebStockCommitStore(acquire);
  return {
    query,
    dispose,
    acquire,
    caller,
    run: () => commitExactFrame(frame, caller.signal),
  };
}

afterEach(() => vi.restoreAllMocks());

it('promotes the exact provisional tuple only after the same session returns a COMMIT tag', async () => {
  const job = setup();
  const ack = Promise.withResolvers<ReturnType<typeof result>>();
  const sentCommit = Promise.withResolvers<void>();
  job.query.mockResolvedValueOnce(result('SELECT', [{ receipt: provisional }]));
  job.query.mockImplementationOnce(() => {
    sentCommit.resolve();
    return ack.promise;
  });
  const waiting = job.run();
  await sentCommit.promise;
  expect(job.acquire).toHaveBeenCalledExactlyOnceWith(job.caller.signal);
  expect(job.query.mock.calls).toEqual([
    [begin],
    [enforceDurability],
    [
      select,
      [
        frame.batchId,
        frame.leaseId,
        frame.proofId,
        frame.authorityId,
        frame.permitId,
        1_790_000_000,
        1_790_000_015,
        frame.wireSha256,
      ],
    ],
    ['COMMIT'],
  ]);
  expect(job.dispose).not.toHaveBeenCalled();
  ack.resolve(result('COMMIT'));
  expect(await waiting).toEqual({ ...provisional, status: 'committed' });
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
});

it.each([
  'wrong tag',
  'unexpected rows',
  'lost',
] as const)('discards the session without issuing the admission query on %s durability acknowledgement', async (kind) => {
  const job = setup(false);
  if (kind === 'lost')
    job.query.mockRejectedValueOnce(Error('synthetic settings response lost'));
  else
    job.query.mockResolvedValueOnce(
      kind === 'wrong tag' ? result('RESET') : result('SET', [{}])
    );
  expect(await job.run()).toBeNull();
  expect(job.query.mock.calls).toEqual([[begin], [enforceDurability]]);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it.each([
  ['no authorization', null],
  ['wrong status', { ...provisional, status: 'committed' }],
  ['wrong authority', { ...provisional, authorityId: frame.leaseId }],
  [
    'wrong attempt',
    { ...provisional, attemptId: 'ffffffff-ffff-ffff-ffff-ffffffffffff' },
  ],
  ['wrong wire digest', { ...provisional, wireSha256: 'b'.repeat(64) }],
  [
    'an unexpected field',
    { ...provisional, refreshToken: 'synthetic-nonsense' },
  ],
] as const)('rolls back %s before recycling the connection', async (_label, value) => {
  const job = setup();
  job.query.mockResolvedValueOnce(result('SELECT', [{ receipt: value }]));
  job.query.mockResolvedValueOnce(result('ROLLBACK'));
  expect(await job.run()).toBeNull();
  expect(job.query.mock.calls.map(([sql]) => sql)).toEqual([
    begin,
    enforceDurability,
    select,
    'ROLLBACK',
  ]);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
});

it.each([
  'ROLLBACK',
  'COMMIT PREPARED',
  'commit',
  'lost',
  'unexpected rows',
] as const)('does not infer a successful commit from %s', async (kind) => {
  const job = setup();
  job.query.mockResolvedValueOnce(result('SELECT', [{ receipt: provisional }]));
  if (kind === 'lost')
    job.query.mockRejectedValueOnce(Error('synthetic network loss'));
  else
    job.query.mockResolvedValueOnce(
      kind === 'unexpected rows'
        ? result('COMMIT', [provisional])
        : result(kind)
    );
  expect(await job.run()).toBeNull();
  expect(job.query.mock.calls.map(([sql]) => sql)).toEqual([
    begin,
    enforceDurability,
    select,
    'COMMIT',
  ]);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it('discards the session on abort even if an eventual COMMIT response claims success', async () => {
  const job = setup();
  const ack = Promise.withResolvers<ReturnType<typeof result>>();
  const sentCommit = Promise.withResolvers<void>();
  job.query.mockResolvedValueOnce(result('SELECT', [{ receipt: provisional }]));
  job.query.mockImplementationOnce(() => {
    sentCommit.resolve();
    return ack.promise;
  });
  const waiting = job.run();
  await sentCommit.promise;
  job.caller.abort();
  expect(await waiting).toBeNull();
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
  ack.resolve(result('COMMIT'));
  await Promise.resolve();
  expect(job.dispose).toHaveBeenCalledTimes(1);
  expect(job.query).toHaveBeenCalledTimes(4);
});

it('discards a session obtained after cancellation without issuing a statement', async () => {
  const job = setup();
  const acquired = Promise.withResolvers<{
    query: typeof job.query;
    dispose: typeof job.dispose;
  }>();
  job.acquire.mockReturnValueOnce(acquired.promise);
  const waiting = job.run();
  job.caller.abort();
  expect(await waiting).toBeNull();
  expect(job.query).not.toHaveBeenCalled();
  acquired.resolve({ query: job.query, dispose: job.dispose });
  await Promise.resolve();
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it('returns no acknowledgement if the caller cancels during session handoff', async () => {
  const job = setup();
  job.query.mockResolvedValueOnce(result('SELECT', [{ receipt: provisional }]));
  job.query.mockResolvedValueOnce(result('COMMIT'));
  job.dispose.mockImplementationOnce(() => job.caller.abort());
  expect(await job.run()).toBeNull();
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
});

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
const showFsync = 'SHOW fsync';
const select =
  'SELECT jumia_stock_private.commit_source_stock_attempt($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::numeric,$7::numeric,$8::text) AS receipt';
const commands = [begin, enforceDurability, showFsync, select];
const result = (command: string, rows: unknown[] = []) => ({ command, rows });
type State = 'I' | 'T' | 'E' | null;

function setup(queueDurability = true, initial: State = 'I') {
  let state = initial;
  vi.spyOn(Date, 'now').mockReturnValue(1_790_000_000_999);
  const query =
    vi.fn<
      (sql: string, values?: unknown[]) => Promise<ReturnType<typeof result>>
    >();
  const reply = (command: string, next: State, rows?: unknown[]) =>
    query.mockImplementationOnce(async () => {
      state = next;
      return result(command, rows);
    });
  reply('BEGIN', 'T');
  if (queueDurability) {
    reply('SET', 'T');
    reply('SHOW', 'T', [{ fsync: 'on' }]);
  }
  const dispose = vi.fn<(mode: 'reuse' | 'discard') => unknown>(() => true);
  const session = {
    query,
    getTransactionStatus: () => state,
    dispose: (mode: 'reuse' | 'discard') => dispose(mode) as boolean,
  };
  const acquire = vi.fn(async (_signal: AbortSignal) => session);
  const caller = new AbortController();
  const { commitExactFrame } = createJumiaWebStockCommitStore(acquire);
  return {
    query,
    statements: () => query.mock.calls.map(([sql]) => sql),
    dispose,
    acquire,
    caller,
    session,
    setState: (next: State) => {
      state = next;
    },
    reply,
    run: () => commitExactFrame(frame, caller.signal),
  };
}

afterEach(() => vi.restoreAllMocks());

it.each([
  ['initial', 'T', 0],
  ['initial', 'E', 0],
  ['initial', null, 0],
  ['BEGIN', 'I', 1],
  ['SET', 'E', 2],
  ['SHOW', 'I', 3],
  ['SELECT', 'I', 4],
  ['COMMIT', 'T', 5],
  ['COMMIT', null, 5],
] as const)('never authorizes a stock send with %s state %s', async (phase, wrong, steps) => {
  const job = setup(false, phase === 'initial' ? wrong : 'I');
  job.query.mockReset();
  job.reply('BEGIN', phase === 'BEGIN' ? wrong : 'T');
  job.reply('SET', phase === 'SET' ? wrong : 'T');
  job.reply('SHOW', phase === 'SHOW' ? wrong : 'T', [{ fsync: 'on' }]);
  job.reply('SELECT', phase === 'SELECT' ? wrong : 'T', [
    { receipt: provisional },
  ]);
  job.reply('COMMIT', phase === 'COMMIT' ? wrong : 'I');
  expect(await job.run()).toBeNull();
  expect(job.statements()).toEqual([...commands, 'COMMIT'].slice(0, steps));
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

const fsyncAccessor = Object.create(null, { fsync: { get: () => 'on' } });
it.each([
  ['off', 'SHOW', [{ fsync: 'off' }]],
  ['wrong tag', 'SELECT', [{ fsync: 'on' }]],
  ['wrong type', 'SHOW', [{ fsync: true }]],
  ['extra row', 'SHOW', [{ fsync: 'on' }, { fsync: 'on' }]],
  ['accessor', 'SHOW', [fsyncAccessor]],
] as const)('does not execute stock admission with %s fsync evidence', async (_label, tag, rows) => {
  const job = setup(false);
  job.reply('SET', 'T');
  job.reply(tag, 'T', [...rows]);
  expect(await job.run()).toBeNull();
  expect(job.query.mock.calls.flat()).toEqual(commands.slice(0, 3));
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

const failures = ['void', false, 'throw', 'pending', 'reject', 'thenable'];
it.each(
  failures
)('does not authorize a send when the disposal acknowledgment is %s', async (failure) => {
  const job = setup();
  const late = Promise.withResolvers<boolean>();
  job.reply('SELECT', 'T', [{ receipt: provisional }]);
  job.reply('COMMIT', 'I');
  job.dispose.mockImplementationOnce(() => {
    if (failure === 'throw') throw Error('synthetic dispose failure');
    if (failure === false) return false;
    if (failure === 'pending' || failure === 'reject') return late.promise;
    if (failure === 'thenable')
      return Object.defineProperty({}, 'then', {
        get() {
          throw Error('synthetic rejection');
        },
      });
    return undefined;
  });
  expect(await job.run()).toBeNull();
  if (failure === 'pending') late.resolve(true);
  if (failure === 'reject') late.reject(Error('synthetic late rejection'));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
});

it('promotes the exact provisional tuple only after an idle COMMIT acknowledgment', async () => {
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
    [showFsync],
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
  job.setState('I');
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
  ['authoritative rollback', 'ROLLBACK', 'I', 'reuse'],
  ['non-idle rollback', 'ROLLBACK', 'T', 'discard'],
  ['wrong rollback tag', 'COMMIT', 'I', 'discard'],
] as const)('treats SQL NULL as held with %s', async (_label, tag, state, disposition) => {
  const job = setup();
  job.reply('SELECT', 'T', [{ receipt: null }]);
  job.reply(tag, state);
  expect(await job.run()).toBeNull();
  expect(job.statements()).toEqual([...commands, 'ROLLBACK']);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith(disposition);
});

it.each([
  ['extraColumn', true],
  ['status', 'committed'],
  ['authorityId', frame.leaseId],
  ['attemptId', 'ffffffff-ffff-ffff-ffff-ffffffffffff'],
  ['wireSha256', 'b'.repeat(64)],
  ['refreshToken', 'synthetic-nonsense'],
] as const)('discards malformed %s without another statement', async (key, value) => {
  const job = setup();
  const row =
    key === 'extraColumn'
      ? { receipt: provisional, extra: value }
      : { receipt: { ...provisional, [key]: value } };
  job.reply('SELECT', 'T', [row]);
  expect(await job.run()).toBeNull();
  expect(job.statements()).toEqual(commands);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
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
    job.reply(
      kind === 'unexpected rows' ? 'COMMIT' : kind,
      'I',
      kind === 'unexpected rows' ? [provisional] : []
    );
  expect(await job.run()).toBeNull();
  expect(job.statements()).toEqual([...commands, 'COMMIT']);
  expect(job.acquire).toHaveBeenCalledOnce();
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it.each([
  'SHOW',
  'COMMIT',
] as const)('discards at cancellation before a late %s acknowledgment', async (phase) => {
  const job = setup(phase === 'COMMIT');
  const ack = Promise.withResolvers<ReturnType<typeof result>>();
  const sentCommit = Promise.withResolvers<void>();
  if (phase === 'COMMIT') job.reply('SELECT', 'T', [{ receipt: provisional }]);
  else job.reply('SET', 'T');
  job.query.mockImplementationOnce(() => {
    sentCommit.resolve();
    return ack.promise;
  });
  const waiting = job.run();
  await sentCommit.promise;
  job.caller.abort();
  expect(await waiting).toBeNull();
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
  job.setState(phase === 'COMMIT' ? 'I' : 'T');
  ack.resolve(result(phase, phase === 'SHOW' ? [{ fsync: 'on' }] : []));
  await Promise.resolve();
  expect(job.dispose).toHaveBeenCalledTimes(1);
  expect(job.query).toHaveBeenCalledTimes(phase === 'COMMIT' ? 5 : 3);
});

it('discards a session obtained after cancellation without issuing a statement', async () => {
  const job = setup();
  const acquired = Promise.withResolvers<typeof job.session>();
  job.acquire.mockReturnValueOnce(acquired.promise);
  const waiting = job.run();
  job.caller.abort();
  expect(await waiting).toBeNull();
  expect(job.query).not.toHaveBeenCalled();
  acquired.resolve(job.session);
  await Promise.resolve();
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it('returns no acknowledgement if the caller cancels during session handoff', async () => {
  const job = setup();
  job.reply('SELECT', 'T', [{ receipt: provisional }]);
  job.reply('COMMIT', 'I');
  job.dispose.mockImplementationOnce(() => {
    job.caller.abort();
    return true;
  });
  expect(await job.run()).toBeNull();
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
});

import { expect, it, vi } from 'vitest';
import { createJumiaWebOrderNativeIssuance } from './web-order-native-issuance';
import { selectWebOrderSyncRows } from './web-order-sync-selection';

const id = (n: number) =>
  `39100000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const checkpoint = '2004-05-06T08:09:10Z';
const floor = '2004-05-06T07:08:09Z';
const openArgs = { integrationId: id(2), observationId: id(5), checkpoint };
const renewArgs = {
  windowId: id(6),
  priorLeaseId: id(6),
  observationId: id(7),
};
const first = () => ({
  windowId: id(6),
  leaseId: id(6),
  credentialVersion: '3',
  priorCursor: floor,
  updatedAfter: floor,
  checkpoint,
  expiresAt: Date.now() + 10_000,
  environment: 'staging' as const,
  row: {
    id: id(2),
    merchant_id: id(1),
    shop_id: id(3),
    country_code: 'NG' as const,
    marketplace_key: 'market-ng',
    connection_method: 'self_authorization' as const,
    jumia_authorization_id: id(4),
    sync_config: { orders: true, stock: false },
    platform: 'jumia' as const,
    is_active: true as const,
  },
});
const begin = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const durability = "SET LOCAL synchronous_commit = 'on'";
const openSql =
  'SELECT jumia_order_private.open_native_order_selection(p_integration => $1::uuid,p_observation => $2::uuid,p_upper => $3::timestamptz) AS result';
const renewSql =
  'SELECT jumia_order_private.renew_native_order_selection(p_window => $1::uuid,p_old_lease => $2::uuid,p_observation => $3::uuid) AS result';
const failure = /^Jumia native order issuance transaction unconfirmed$/;
type State = 'I' | 'T' | 'E' | null;
const raw = (command: string, rows: readonly unknown[] = []) => ({
  command,
  rows,
});
const expectCommitBeforeSettled = (
  commit: Promise<void>,
  settled: Promise<unknown>
) =>
  expect(
    Promise.race([commit.then(() => 'commit'), settled.then(() => 'settled')])
  ).resolves.toBe('commit');
function sessionFixture(initial: State = 'I') {
  let state = initial;
  const query =
    vi.fn<
      (sql: string, values?: unknown[]) => Promise<ReturnType<typeof raw>>
    >();
  const dispose = vi.fn((_use: 'reuse' | 'discard') => true);
  const session = {
    query,
    getTransactionStatus: () => state,
    dispose: (use: 'reuse' | 'discard') => dispose(use),
  };
  const acquire = vi.fn(async (_signal: AbortSignal) => session);
  const executor = createJumiaWebOrderNativeIssuance(acquire);
  const controller = new AbortController();
  const reply = (tag: string, next: State, rows?: readonly unknown[]) =>
    query.mockImplementationOnce(async () => {
      state = next;
      return raw(tag, rows);
    });
  return {
    query,
    dispose,
    acquire,
    session,
    controller,
    start: (fsync = 'on') => {
      reply('BEGIN', 'T');
      reply('SET', 'T');
      reply('SHOW', 'T', [{ fsync }]);
    },
    select: (value: unknown) => reply('SELECT', 'T', [{ result: value }]),
    reply,
    setState: (next: State) => {
      state = next;
    },
    open: (args = openArgs) => executor.open(args, controller.signal),
    renew: () => executor.renew(renewArgs, controller.signal),
  };
}

it.each([
  'open',
  'renew',
] as const)('returns only the exact %s receipt after COMMIT, ReadyForQuery idle and disposition', async (operation) => {
  const job = sessionFixture();
  const expected =
    operation === 'open' ? first() : { ...first(), leaseId: id(8) };
  job.start();
  job.select(expected);
  const commitSeen = Promise.withResolvers<void>();
  const ack = Promise.withResolvers<ReturnType<typeof raw>>();
  job.query.mockImplementationOnce(() => {
    commitSeen.resolve();
    return ack.promise;
  });
  const opening = job[operation]();
  const resolved = vi.fn();
  const settled = opening.then(resolved, () => undefined);
  await expectCommitBeforeSettled(commitSeen.promise, settled);
  const exact =
    operation === 'open'
      ? [openSql, [id(2), id(5), checkpoint]]
      : [renewSql, [id(6), id(6), id(7)]];
  expect(job.query.mock.calls).toEqual([
    [begin],
    [durability],
    ['SHOW fsync'],
    exact,
    ['COMMIT'],
  ]);
  expect(resolved).not.toHaveBeenCalled();
  expect(job.dispose).not.toHaveBeenCalled();
  job.setState('I');
  ack.resolve(raw('COMMIT'));
  const receipt = await opening;
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
  expect(receipt).toEqual(expected);
  if (!receipt) throw new Error('missing committed receipt');
  expect(Object.isFrozen(receipt.row.sync_config)).toBe(true);
  const rows = await selectWebOrderSyncRows(
    async () => [receipt],
    'staging',
    job.controller.signal
  );
  expect(rows[0]).toMatchObject({
    leaseId: expected.leaseId,
    priorCursor: floor,
    updatedAfter: floor,
    checkpoint,
  });
});

it('requires a committed SQL NULL to report held', async () => {
  const job = sessionFixture();
  job.start();
  job.select(null);
  job.reply('COMMIT', 'I');
  await expect(job.open()).resolves.toBeNull();
  expect(job.query.mock.calls.at(-1)).toEqual(['COMMIT']);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
});
it.each([
  ['read-set field', () => ({ ...first(), observationId: id(5) })],
  [
    'legacy cursor',
    () => ({ ...first(), row: { ...first().row, last_sync_at: floor } }),
  ],
  [
    'nonboolean stock value',
    () => ({
      ...first(),
      row: { ...first().row, sync_config: { stock: 'true' } },
    }),
  ],
  [
    'fractional UTC prior',
    () => ({ ...first(), priorCursor: '2004-05-06T07:08:09.001Z' }),
  ],
  [
    'widened lower',
    () => ({ ...first(), updatedAfter: '2004-05-06T06:58:08Z' }),
  ],
  [
    'unexpected integration',
    () => ({ ...first(), row: { ...first().row, id: id(9) } }),
  ],
  [
    'unexpected upper',
    () => ({ ...first(), checkpoint: '2004-05-06T08:09:11Z' }),
  ],
  ['unexpected open window', () => ({ ...first(), windowId: id(9) })],
  ['expired receipt', () => ({ ...first(), expiresAt: Date.now() - 1 })],
] as const)('discards provisional issuance with a %s', async (_kind, make) => {
  const job = sessionFixture();
  job.start();
  job.select(make());
  await expect(job.open()).rejects.toThrow(failure);
  expect(job.query.mock.calls.at(-1)?.[0]).toBe(openSql);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it('rejects renewing with the old lease masquerading as the new receipt', async () => {
  const job = sessionFixture();
  job.start();
  job.select(first());
  await expect(job.renew()).rejects.toThrow(failure);
  expect(job.query.mock.calls.at(-1)?.[0]).toBe(renewSql);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it.each([
  ['ROLLBACK', 'I', []],
  ['COMMIT', 'T', []],
  ['COMMIT', 'I', [{}]],
] as const)('never exposes an uncertain %s/%s receipt', async (tag, state, rows) => {
  const job = sessionFixture();
  job.start();
  job.select(first());
  job.reply(tag, state, rows);
  await expect(job.open()).rejects.toThrow(failure);
  expect(job.query).toHaveBeenCalledTimes(5);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});
it('does not issue when fsync is off', async () => {
  const job = sessionFixture();
  job.start('off');
  await expect(job.open()).rejects.toThrow(failure);
  expect(job.query.mock.calls.at(-1)).toEqual(['SHOW fsync']);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});
it('rejects outside input before acquiring a native session', async () => {
  const job = sessionFixture();
  await expect(
    job.open({ ...openArgs, checkpoint: '2004-05-06T08:09:10.001Z' })
  ).rejects.toThrow(failure);
  expect(job.acquire).not.toHaveBeenCalled();
});

it('discards an aborted COMMIT without retry or a late receipt', async () => {
  const job = sessionFixture();
  job.start();
  job.select(first());
  const commitSeen = Promise.withResolvers<void>();
  const late = Promise.withResolvers<ReturnType<typeof raw>>();
  job.query.mockImplementationOnce(() => {
    commitSeen.resolve();
    return late.promise;
  });
  const opening = job.open();
  const settled = opening.then(
    () => undefined,
    () => undefined
  );
  await expectCommitBeforeSettled(commitSeen.promise, settled);
  job.controller.abort();
  await expect(opening).rejects.toThrow(failure);
  job.setState('I');
  late.resolve(raw('COMMIT'));
  expect(job.query).toHaveBeenCalledTimes(5);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it.each([
  'false',
  'throw',
  'late true',
  'late rejection',
])('rejects a %s release acknowledgement without awaiting or leaking it', async (mode) => {
  const job = sessionFixture();
  const late = Promise.withResolvers<boolean>();
  job.start();
  job.select(first());
  job.reply('COMMIT', 'I');
  job.session.dispose = (use) => {
    job.dispose(use);
    if (mode === 'false') return false;
    if (mode === 'throw') throw new Error('fixture disposition failed');
    return late.promise as unknown as boolean;
  };
  await expect(job.open()).rejects.toThrow(failure);
  if (mode === 'late true') late.resolve(true);
  if (mode === 'late rejection') late.reject(new Error('bad driver release'));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
});

it('drains a malformed discard from an acquisition that arrives after abort', async () => {
  const job = sessionFixture();
  const acquisition = Promise.withResolvers<typeof job.session>();
  const discarded = Promise.withResolvers<boolean>();
  job.acquire.mockReturnValueOnce(acquisition.promise);
  job.session.dispose = (use) => {
    job.dispose(use);
    return discarded.promise as unknown as boolean;
  };
  const pending = job.open();
  job.controller.abort();
  await expect(pending).rejects.toThrow(failure);
  acquisition.resolve(job.session);
  discarded.reject(new Error('bad driver discard'));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(job.query).not.toHaveBeenCalled();
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

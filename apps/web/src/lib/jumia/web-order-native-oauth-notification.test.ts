import { expect, it, vi } from 'vitest';
import { createJumiaWebNativeOAuthOrderNotification } from './web-order-native-oauth-notification';

const id = (n: number) =>
  `34700000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const lease = id(1);
const order = 'opaque/order-新';
const canonical = id(2);
const attempt = id(3);
const begin = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const durable = "SET LOCAL synchronous_commit = 'on'";
const claimSql =
  'SELECT jumia_order_private.claim_native_oauth_order_notification(p_lease => $1::uuid,p_order => $2::text,p_canonical => $3::uuid) AS result';
const confirmSql =
  'SELECT jumia_order_private.confirm_native_oauth_order_notification(p_lease => $1::uuid,p_order => $2::text,p_canonical => $3::uuid,p_attempt => $4::uuid) AS result';
const delivered = { status: 'delivered' };
const claimed = () => ({
  status: 'claimed',
  attemptId: attempt,
  expiresAt: Date.now() + 10_000,
});
const raw = (command: string, rows: readonly unknown[] = []) => ({
  command,
  rows,
});
type State = 'I' | 'T' | 'E' | null;
type Mode = 'reuse' | 'discard';

function session(initial: State = 'I') {
  let state = initial;
  const query =
    vi.fn<
      (sql: string, values?: unknown[]) => Promise<ReturnType<typeof raw>>
    >();
  const dispose = vi.fn((_mode: Mode) => true);
  const reply = (command: string, next: State, rows?: readonly unknown[]) =>
    query.mockImplementationOnce(async () => {
      state = next;
      return raw(command, rows);
    });
  const start = () => {
    reply('BEGIN', 'T');
    reply('SET', 'T');
    reply('SHOW', 'T', [{ fsync: 'on' }]);
  };
  return {
    query,
    reply,
    dispose,
    start,
    select: (value: unknown) => reply('SELECT', 'T', [{ result: value }]),
    setState: (next: State) => {
      state = next;
    },
    port: {
      query,
      getTransactionStatus: () => state,
      dispose: (mode: Mode) => dispose(mode),
    },
  };
}

function fixture() {
  const claim = session();
  const confirm = session();
  const signal = new AbortController();
  const sender = vi.fn(async () => true);
  const acquire = vi.fn(async () => claim.port);
  acquire.mockResolvedValueOnce(claim.port).mockResolvedValueOnce(confirm.port);
  const open = createJumiaWebNativeOAuthOrderNotification(acquire, sender);
  return {
    claim,
    confirm,
    signal,
    sender,
    acquire,
    open,
    start: () => open(lease, order, canonical, signal.signal),
  };
}

const expected = (select: string, values: string[]) => [
  [begin],
  [durable],
  ['SHOW fsync'],
  [select, values],
  ['COMMIT'],
];

it('releases one exact claim only after native COMMIT, then confirms the same attempt', async () => {
  const f = fixture();
  const commitSeen = Promise.withResolvers<void>();
  const commit = Promise.withResolvers<ReturnType<typeof raw>>();
  f.claim.start();
  f.claim.select(claimed());
  f.claim.query.mockImplementationOnce(() => {
    commitSeen.resolve();
    return commit.promise;
  });
  f.confirm.start();
  f.confirm.select(delivered);
  f.confirm.reply('COMMIT', 'I');
  const pending = f.start();
  expect(
    await Promise.race([
      commitSeen.promise.then(() => 'commit'),
      pending.then(() => 'settled'),
    ])
  ).toBe('commit');
  expect(f.claim.dispose).not.toHaveBeenCalled();
  expect(f.sender).not.toHaveBeenCalled();
  f.claim.setState('I');
  commit.resolve(raw('COMMIT'));
  const receipt = await pending;
  if (receipt?.status !== 'claimed') throw Error('Expected native claim');

  expect(
    await Promise.all([
      receipt.sendAndRecordOnce(f.signal.signal),
      receipt.sendAndRecordOnce(f.signal.signal),
    ])
  ).toEqual([true, false]);
  expect(f.claim.query.mock.calls).toEqual(
    expected(claimSql, [lease, order, canonical])
  );
  expect(f.confirm.query.mock.calls).toEqual(
    expected(confirmSql, [lease, order, canonical, attempt])
  );
  expect(f.claim.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
  expect(f.confirm.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
  expect(f.sender).toHaveBeenCalledExactlyOnceWith(
    {
      leaseId: lease,
      jumiaOrderId: order,
      canonicalId: canonical,
    },
    expect.any(AbortSignal)
  );
  expect(f.claim.dispose.mock.invocationCallOrder[0]).toBeLessThan(
    f.sender.mock.invocationCallOrder[0]
  );
});

it.each([
  ['lost', null, 'I'],
  ['rollback', 'ROLLBACK', 'I'],
  ['not idle', 'COMMIT', 'T'],
] as const)('does not expose a claim on %s native COMMIT', async (_label, tag, state) => {
  const f = fixture();
  f.claim.start();
  f.claim.select(claimed());
  if (tag) f.claim.reply(tag, state);
  else f.claim.query.mockRejectedValueOnce(Error('private driver diagnostic'));
  expect(await f.start()).toBeNull();
  expect(f.claim.query.mock.calls).toEqual(
    expected(claimSql, [lease, order, canonical])
  );
  expect(f.acquire).toHaveBeenCalledOnce();
  expect(f.claim.dispose).toHaveBeenCalledExactlyOnceWith('discard');
  expect(f.sender).not.toHaveBeenCalled();
});

it.each([
  { status: 'claimed', attemptId: 'not-a-uuid', expiresAt: 1 },
  { status: 'delivered', deliveryToken: 'unexpected' },
  false,
])('does not commit malformed native claim %j', async (value) => {
  const f = fixture();
  f.claim.start();
  f.claim.select(value);
  expect(await f.start()).toBeNull();
  expect(f.claim.query.mock.calls).toEqual(
    expected(claimSql, [lease, order, canonical]).slice(0, 4)
  );
  expect(f.claim.dispose).toHaveBeenCalledExactlyOnceWith('discard');
  expect(f.sender).not.toHaveBeenCalled();
});

it.each([
  null,
  delivered,
])('treats a committed retained %j as observation only', async (value) => {
  const f = fixture();
  f.claim.start();
  f.claim.select(value);
  f.claim.reply('COMMIT', 'I');
  expect(await f.start()).toEqual(value);
  expect(f.claim.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
  expect(f.sender).not.toHaveBeenCalled();
});

it.each([
  'sender',
  'confirm',
] as const)('never retries an unknown %s acknowledgment', async (lost) => {
  const f = fixture();
  f.claim.start();
  f.claim.select(claimed());
  f.claim.reply('COMMIT', 'I');
  if (lost === 'sender') f.sender.mockRejectedValueOnce(Error('lost send ack'));
  else {
    f.confirm.start();
    f.confirm.select(delivered);
    f.confirm.query.mockRejectedValueOnce(Error('lost confirm ack'));
  }
  const receipt = await f.start();
  if (receipt?.status !== 'claimed') throw Error('Expected native claim');
  expect(await receipt.sendAndRecordOnce(f.signal.signal)).toBe(false);
  expect(await receipt.sendAndRecordOnce(f.signal.signal)).toBe(false);
  expect(f.sender).toHaveBeenCalledOnce();
  expect(f.acquire).toHaveBeenCalledTimes(lost === 'sender' ? 1 : 2);
  if (lost === 'confirm')
    expect(f.confirm.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it('does not authorize a sender after losing a claim reply across processes', async () => {
  let storedPending = false;
  const first = fixture();
  first.claim.start();
  first.claim.select(claimed());
  first.claim.query.mockImplementationOnce(async () => {
    storedPending = true;
    first.claim.setState('I');
    throw Error('synthetic committed claim reply lost');
  });
  expect(await first.start()).toBeNull();
  expect(first.sender).not.toHaveBeenCalled();
  // A new native session sees the retained pending attempt, not a new claim.
  const restarted = fixture();
  restarted.claim.start();
  restarted.claim.select(storedPending ? null : claimed());
  restarted.claim.reply('COMMIT', 'I');
  expect(await restarted.start()).toBeNull();
  expect(restarted.sender).not.toHaveBeenCalled();
});

it('holds after a nonconforming async session release, even if it later rejects', async () => {
  const f = fixture();
  const release = Promise.withResolvers<boolean>();
  f.claim.start();
  f.claim.select(claimed());
  f.claim.reply('COMMIT', 'I');
  f.claim.port.dispose = (mode) => {
    f.claim.dispose(mode);
    return release.promise as unknown as boolean;
  };
  expect(await f.start()).toBeNull();
  release.reject(Error('late release failure'));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(f.claim.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
  expect(f.sender).not.toHaveBeenCalled();
});

it('discards one late acquisition on abort without executing SQL', async () => {
  const f = fixture();
  const acquisition = Promise.withResolvers<typeof f.claim.port>();
  f.acquire.mockReset().mockReturnValueOnce(acquisition.promise);
  const waiting = f.start();
  f.signal.abort();
  expect(await waiting).toBeNull();
  acquisition.resolve(f.claim.port);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(f.claim.dispose).toHaveBeenCalledExactlyOnceWith('discard');
  expect(f.claim.query).not.toHaveBeenCalled();
  expect(f.sender).not.toHaveBeenCalled();
});

it('discards an aborted claim COMMIT and ignores its late positive tag', async () => {
  const f = fixture();
  const sent = Promise.withResolvers<void>();
  const late = Promise.withResolvers<ReturnType<typeof raw>>();
  f.claim.start();
  f.claim.select(claimed());
  f.claim.query.mockImplementationOnce(() => {
    sent.resolve();
    return late.promise;
  });
  const waiting = f.start();
  await sent.promise;
  f.signal.abort();
  expect(await waiting).toBeNull();
  f.claim.setState('I');
  late.resolve(raw('COMMIT'));
  expect(f.claim.dispose).toHaveBeenCalledExactlyOnceWith('discard');
  expect(f.sender).not.toHaveBeenCalled();
});

it('rejects sentinel UUIDs before acquiring the native session', async () => {
  const f = fixture();
  expect(
    await f.open(
      '00000000-0000-0000-0000-000000000000',
      order,
      canonical,
      f.signal.signal
    )
  ).toBeNull();
  expect(f.acquire).not.toHaveBeenCalled();
});

import { expect, it, vi } from 'vitest';
import { createJumiaWebOrderNativeIssuance } from './web-order-native-issuance';

const integrationId = 'a1000000-0000-4000-8000-000000000002';
const observationId = 'a1000000-0000-4000-8000-000000000005';
const windowId = 'a1000000-0000-4000-8000-000000000006';
const otherId = 'a1000000-0000-4000-8000-000000000009';
const checkpoint = '2004-05-06T08:09:10Z';
const floor = '2004-05-06T07:08:09Z';
const args = { integrationId, observationId, checkpoint };
const begin = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const durability = "SET LOCAL synchronous_commit = 'on'";
const openSql =
  'SELECT jumia_order_private.open_native_oauth_order_selection(p_integration => $1::uuid,p_observation => $2::uuid,p_upper => $3::timestamptz) AS result';
const issuance = [
  [begin],
  [durability],
  ['SHOW fsync'],
  [openSql, [integrationId, observationId, checkpoint]],
];
const failure = /^Jumia native order issuance transaction unconfirmed$/;

function oauthReceipt() {
  const shopId = 'a1000000-0000-4000-8000-000000000003';
  return {
    windowId,
    leaseId: windowId,
    credentialVersion: '3',
    priorCursor: floor,
    updatedAfter: floor,
    checkpoint,
    expiresAt: Date.now() + 60_000,
    environment: 'staging',
    row: {
      id: integrationId,
      merchant_id: 'a1000000-0000-4000-8000-000000000001',
      shop_id: shopId,
      country_code: null,
      marketplace_key: 'oauth',
      connection_method: 'oauth',
      jumia_authorization_id: null,
      sync_config: { orders: true, stock: false },
      platform: 'jumia',
      is_active: true,
    },
    oauthAuthority: {
      connectionType: 'oauth',
      shopId,
      familyId: 'a1000000-0000-4000-8000-000000000004',
      credentialVersion: '3',
      orderCountries: ['GH', 'NG'],
    },
  };
}

type Status = 'I' | 'T' | 'E' | null;
type Reply = { command: string; rows: readonly unknown[] };

function sessionFixture(projection: unknown) {
  let status: Status = 'I';
  const controller = new AbortController();
  const query = vi.fn<(sql: string, values?: unknown[]) => Promise<Reply>>();
  const dispose = vi.fn((_disposition: 'reuse' | 'discard') => true);
  const acquire = vi.fn(async (_signal: AbortSignal) => ({
    query,
    dispose,
    getTransactionStatus: () => status,
  }));
  const adapter = createJumiaWebOrderNativeIssuance(acquire);
  const reply = (
    command: string,
    next: Status,
    rows: readonly unknown[] = []
  ) =>
    query.mockImplementationOnce(async () => {
      status = next;
      return { command, rows };
    });
  reply('BEGIN', 'T');
  reply('SET', 'T');
  reply('SHOW', 'T', [{ fsync: 'on' }]);
  reply('SELECT', 'T', [{ result: projection }]);

  return {
    adapter,
    controller,
    query,
    acquire,
    dispose,
    reply,
    holdCommit: () => {
      const entered = Promise.withResolvers<'commit'>();
      const ack = Promise.withResolvers<Reply>();
      query.mockImplementationOnce(() => {
        entered.resolve('commit');
        return ack.promise;
      });
      return {
        entered: entered.promise,
        respond: () => {
          status = 'I';
          ack.resolve({ command: 'COMMIT', rows: [] });
        },
      };
    },
    openOAuth: (input = args) => adapter.openOAuth(input, controller.signal),
  };
}

it('exposes the exact ordered OAuth family receipt only after the fixed open and native COMMIT/I', async () => {
  const projected = oauthReceipt();
  const job = sessionFixture(projected);
  expect(job.adapter.openOAuth).toBeTypeOf('function');
  const commit = job.holdCommit();
  const pending = job.openOAuth();
  const settled = pending.then(
    () => 'settled',
    () => 'settled'
  );

  await expect(Promise.race([commit.entered, settled])).resolves.toBe('commit');
  expect(job.query.mock.calls).toEqual([...issuance, ['COMMIT']]);
  expect(job.dispose).not.toHaveBeenCalled();
  commit.respond();

  const committed = await pending;
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
  expect(committed).toEqual(projected);
  expect(committed?.oauthAuthority.orderCountries).toEqual(['GH', 'NG']);
  expect(Object.isFrozen(committed?.oauthAuthority.orderCountries)).toBe(true);
});

it('does not return a committed OAuth selection without literal synchronous reuse acknowledgement', async () => {
  const job = sessionFixture(oauthReceipt());
  job.reply('COMMIT', 'I');
  job.dispose.mockReturnValueOnce(Promise.resolve(true) as unknown as boolean);
  await expect(job.openOAuth()).rejects.toThrow(failure);
  expect(job.query.mock.calls).toEqual([...issuance, ['COMMIT']]);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
});

it('requires exact open request fields before acquiring a session', async () => {
  const job = sessionFixture(oauthReceipt());
  const extra = { ...args, sql: 'COMMIT' };
  await expect(job.openOAuth(extra)).rejects.toThrow(failure);
  expect(job.acquire).not.toHaveBeenCalled();
  expect(job.query).not.toHaveBeenCalled();
});

type Receipt = ReturnType<typeof oauthReceipt>;
const authority = (extra: Record<string, unknown>) => (r: Receipt) => ({
  ...r,
  oauthAuthority: { ...r.oauthAuthority, ...extra },
});
const row = (extra: Record<string, unknown>) => (r: Receipt) => ({
  ...r,
  row: { ...r.row, ...extra },
});
const projections = [
  ['wrong kind', authority({ connectionType: 'self_authorization' })],
  ['unordered countries', authority({ orderCountries: ['NG', 'GH'] })],
  ['duplicate countries', authority({ orderCountries: ['GH', 'GH'] })],
  ['unobserved country', authority({ orderCountries: ['US'] })],
  [
    'noncanonical family ID',
    authority({ familyId: 'A1000000-0000-4000-8000-000000000004' }),
  ],
  ['wrong family version', authority({ credentialVersion: '4' })],
  ['wrong family shop', authority({ shopId: otherId })],
  ['non-null country', row({ country_code: 'NG' })],
  ['non-null authorization', row({ jumia_authorization_id: otherId })],
  ['wrong OAuth namespace', row({ marketplace_key: 'default' })],
  ['unexpected row field', row({ last_sync_at: floor })],
  ['unexpected top-level field', (r) => ({ ...r, observationId })],
  ['unexpected integration', row({ id: otherId })],
  [
    'unexpected checkpoint',
    (r) => ({ ...r, checkpoint: '2004-05-06T08:09:11Z' }),
  ],
  ['unequal initial window and lease', (r) => ({ ...r, leaseId: otherId })],
  [
    'lower bound beyond overlap',
    (r) => ({ ...r, updatedAfter: '2004-05-06T06:58:08Z' }),
  ],
  ['expired receipt', (r) => ({ ...r, expiresAt: Date.now() - 1 })],
  ['too-distant expiry', (r) => ({ ...r, expiresAt: Date.now() + 360_000 })],
] satisfies [string, (r: Receipt) => unknown][];

it.each(
  projections
)('discards a provisional OAuth receipt with %s before commit', async (_name, change) => {
  const job = sessionFixture(change(oauthReceipt()));
  await expect(job.openOAuth()).rejects.toThrow(failure);
  expect(job.query.mock.calls).toEqual(issuance);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it('discards a service-account receipt returned by the OAuth operation', async () => {
  const { oauthAuthority: _oauthAuthority, ...receipt } = oauthReceipt();
  const job = sessionFixture({
    ...receipt,
    row: {
      ...receipt.row,
      country_code: 'NG',
      marketplace_key: 'market-ng',
      connection_method: 'self_authorization',
      jumia_authorization_id: otherId,
    },
  });
  await expect(job.openOAuth()).rejects.toThrow(failure);
  expect(job.query.mock.calls).toEqual(issuance);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it.each([
  'open',
  'renew',
  'contract',
] as const)('discards an OAuth family receipt returned to service-account %s', async (operation) => {
  const job = sessionFixture(oauthReceipt());
  const signal = job.controller.signal;
  const next = { windowId, priorLeaseId: otherId, observationId };
  const pending =
    operation === 'open'
      ? job.adapter.open(args, signal)
      : job.adapter[operation](next, signal);
  await expect(pending).rejects.toThrow(failure);
  expect(job.query).toHaveBeenCalledTimes(4);
  expect(job.query.mock.calls.at(-1)?.[0]).not.toBe(openSql);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it('returns a hold for SQL NULL only after native COMMIT/I', async () => {
  const job = sessionFixture(null);
  job.reply('COMMIT', 'I');
  await expect(job.openOAuth()).resolves.toBeNull();
  expect(job.query.mock.calls).toEqual([...issuance, ['COMMIT']]);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
});

it('rejects a COMMIT tag without an idle native session even for SQL NULL', async () => {
  const job = sessionFixture(null);
  job.reply('COMMIT', 'T');
  await expect(job.openOAuth()).rejects.toThrow(failure);
  expect(job.query.mock.calls).toEqual([...issuance, ['COMMIT']]);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

it('discards a lost OAuth commit acknowledgement with no retry, readback or late receipt', async () => {
  const job = sessionFixture(oauthReceipt());
  const commit = job.holdCommit();
  const pending = job.openOAuth();
  const settled = pending.then(
    () => 'settled',
    () => 'settled'
  );

  await expect(Promise.race([commit.entered, settled])).resolves.toBe('commit');
  job.controller.abort();
  await expect(pending).rejects.toThrow(failure);
  commit.respond();
  expect(job.query.mock.calls).toEqual([...issuance, ['COMMIT']]);
  expect(job.dispose).toHaveBeenCalledExactlyOnceWith('discard');
});

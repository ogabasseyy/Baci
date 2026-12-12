import { expect, it, vi } from 'vitest';
import { createJumiaWebStockTargetIssuanceExecutor } from './web-stock-target-issuance-executor';

const id = (n: number) =>
  `34700000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const scope = {
  environment: 'staging',
  merchantId: id(1),
  integrationId: id(2),
  shopId: id(3),
  grantRevision: '1',
  connectionType: 'oauth',
  familyId: id(4),
} as const;
const args = { p_observation: id(5), p_scope: scope, p_mapping: id(6) };
const permit = {
  purpose: 'stock-target-read',
  lookupId: id(7),
  observationId: args.p_observation,
  sellerSku: 'synthetic-sku',
  scope,
  marketplace: { marketplaceKey: 'jumia-ng', countryCode: 'NG' },
  expiresAt: 5000,
};
const expectedSql = [
  ['BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE'],
  ["SET LOCAL synchronous_commit = 'on'"],
  ['SHOW fsync'],
  [
    'SELECT jumia_stock_private.open_stock_target_lookup(p_observation => $1::uuid,p_scope => $2::jsonb,p_mapping => $3::uuid) AS result',
    [args.p_observation, JSON.stringify(scope), args.p_mapping],
  ],
  ['COMMIT'],
];
const error = /^Jumia stock target issuance transaction unconfirmed$/;
const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));
type Disposition = 'reuse' | 'discard';

function setup(acknowledge: () => unknown) {
  let state: 'I' | 'T' = 'I';
  const query =
    vi.fn<
      (
        sql: string,
        values?: unknown[]
      ) => Promise<{
        command: string;
        rows: readonly unknown[];
      }>
    >();
  const recordDisposition = vi.fn((_mode: Disposition) => true);
  const session = {
    query,
    getTransactionStatus: () => state,
    // A Vitest spy would itself attach a rejection handler to the promise.
    dispose: (mode: Disposition) => {
      recordDisposition(mode);
      return acknowledge() as boolean;
    },
  };
  const acquire = vi.fn(async (_signal: AbortSignal) => session);
  const controller = new AbortController();
  const executor = createJumiaWebStockTargetIssuanceExecutor(acquire);
  const replies = [
    { command: 'BEGIN', rows: [] },
    { command: 'SET', rows: [] },
    { command: 'SHOW', rows: [{ fsync: 'on' }] },
    { command: 'SELECT', rows: [{ result: permit }] },
    { command: 'COMMIT', rows: [] },
  ];
  for (const reply of replies) {
    query.mockImplementationOnce(async () => {
      state = reply.command === 'COMMIT' ? 'I' : 'T';
      return reply;
    });
  }
  return {
    acquire,
    controller,
    query,
    recordDisposition,
    session,
    open: () => executor.open_stock_target_lookup(args, controller.signal),
  };
}

const throwRelease = (): never => {
  throw Error('synthetic release failure');
};
const invalidReleases: [string, (() => unknown) | null][] = [
  ['false', () => false],
  ['void', () => undefined],
  ['truthy', () => 1],
  ['promised true', () => Promise.resolve(true)],
  ['late rejection', null],
  ['throw', throwRelease],
];
it.each(
  invalidReleases
)('never issues a receipt after unconfirmed release: %s', async (_kind, answer) => {
  const late = Promise.withResolvers<boolean>();
  const job = setup(answer ?? (() => late.promise));
  try {
    await expect(job.open()).rejects.toThrow(error);
  } finally {
    if (!answer) {
      late.reject(Error('late synthetic release failure'));
      await nextTurn();
    }
  }
  expect(job.acquire).toHaveBeenCalledExactlyOnceWith(job.controller.signal);
  expect(job.query.mock.calls).toEqual(expectedSql);
  expect(job.recordDisposition).toHaveBeenCalledExactlyOnceWith('reuse');
});

it('discards a late acquisition once without SQL and drains a rejected discard', async () => {
  const discarded = Promise.withResolvers<boolean>();
  const job = setup(() => discarded.promise);
  const pending = Promise.withResolvers<typeof job.session>();
  job.acquire.mockReturnValueOnce(pending.promise);
  const waiting = job.open();
  job.controller.abort();
  await expect(waiting).rejects.toThrow(error);
  pending.resolve(job.session);
  await nextTurn();
  expect(job.recordDisposition).toHaveBeenCalledExactlyOnceWith('discard');
  discarded.reject(Error('late synthetic discard failure'));
  await nextTurn();
  expect(job.acquire).toHaveBeenCalledExactlyOnceWith(job.controller.signal);
  expect(job.query).not.toHaveBeenCalled();
  expect(job.recordDisposition).toHaveBeenCalledExactlyOnceWith('discard');
});

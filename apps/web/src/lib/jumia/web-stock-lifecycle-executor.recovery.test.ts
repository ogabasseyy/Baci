import { describe, expect, it, vi } from 'vitest';
import { createJumiaWebStockLifecycleExecutor } from './web-stock-lifecycle-executor';

const begin = 'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE';
const durability = "SET LOCAL synchronous_commit = 'on'";
const hint =
  'SELECT jumia_stock_private.read_native_issued_stock_work_hint($1::jsonb,$2::uuid) AS result';
const observation =
  'SELECT jumia_operational_private.read_observation($1::uuid,$2::jsonb) AS result';
const scope = {
  environment: 'staging',
  merchantId: '00000000-0000-4000-8000-000000000001',
  integrationId: '00000000-0000-4000-8000-000000000002',
  shopId: '00000000-0000-4000-8000-000000000003',
  grantRevision: '8',
  connectionType: 'oauth',
  familyId: '00000000-0000-4000-8000-000000000004',
} as const;
const target = '00000000-0000-4000-8000-000000000005';
const projected = { boundedScalar: 'synthetic' };

type Executor = ReturnType<typeof createJumiaWebStockLifecycleExecutor>;
type Acquire = Parameters<typeof createJumiaWebStockLifecycleExecutor>[0];
type Scope = Parameters<
  Executor['read_native_issued_stock_work_hint']
>[0]['p_scope'];
type Result = { command: string; rows: unknown[] };

function fixture({
  select = async (): Promise<Result> => ({
    command: 'SELECT',
    rows: [{ result: projected }],
  }),
  beforeCommit = async () => {},
  release = (): unknown => true,
} = {}) {
  let state: 'I' | 'T' = 'I';
  const query = vi.fn(async (sql: string, _values?: unknown[]) => {
    switch (sql) {
      case begin:
        state = 'T';
        return { command: 'BEGIN', rows: [] };
      case durability:
        return { command: 'SET', rows: [] };
      case 'SHOW fsync':
        return { command: 'SHOW', rows: [{ fsync: 'on' }] };
      case 'COMMIT':
        await beforeCommit();
        state = 'I';
        return { command: 'COMMIT', rows: [] };
      case hint:
      case observation:
        return select();
      default:
        throw new Error('Unexpected SQL');
    }
  });
  const dispose = vi.fn(
    (_disposition: 'reuse' | 'discard') => release() as boolean
  );
  return { query, dispose, getTransactionStatus: () => state };
}

const readers = [
  {
    name: 'retained work hint',
    sql: hint,
    args: (json: string) => [json, target],
    read: (executor: Executor, input: Scope, id: string, signal: AbortSignal) =>
      executor.read_native_issued_stock_work_hint(
        { p_scope: input, p_mapping: id },
        signal
      ),
    result: { status: 'committed', value: projected },
    denial: { status: 'committed', value: null },
  },
  {
    name: 'original observation',
    sql: observation,
    args: (json: string) => [target, json],
    read: (executor: Executor, input: Scope, id: string, signal: AbortSignal) =>
      executor.readOriginalObservation(
        { scope: input, observationId: id },
        signal
      ),
    result: projected,
    denial: null,
  },
];

describe.each(readers)('native stock recovery: $name', (reader) => {
  function readFrom(
    session: ReturnType<typeof fixture>,
    signal = new AbortController().signal
  ) {
    const executor = createJumiaWebStockLifecycleExecutor(async () => session);
    return reader.read(executor, scope, target, signal);
  }

  it.each([
    scope,
    {
      environment: scope.environment,
      merchantId: scope.merchantId,
      integrationId: scope.integrationId,
      shopId: scope.shopId,
      grantRevision: scope.grantRevision,
      connectionType: 'self_authorization',
      authorizationId: scope.familyId,
      countryCode: 'NG',
      marketplaceKey: 'jumia-ng',
    } as const,
  ])('binds one frozen-in-time scope over the exclusive session ($connectionType)', async (input) => {
    const gate = Promise.withResolvers<ReturnType<typeof fixture>>();
    const acquire = vi.fn<Acquire>(() => gate.promise);
    const session = fixture();
    const signal = new AbortController().signal;
    const mutable: Scope = { ...input };
    const pending = reader.read(
      createJumiaWebStockLifecycleExecutor(acquire),
      mutable,
      target,
      signal
    );
    mutable.grantRevision = '9';
    gate.resolve(session);
    expect(await pending).toEqual(reader.result);
    expect(acquire.mock.calls).toEqual([[signal]]);
    expect(session.query.mock.calls).toEqual([
      [begin, undefined],
      [durability, undefined],
      ['SHOW fsync', undefined],
      [reader.sql, reader.args(expect.any(String))],
      ['COMMIT', undefined],
    ]);
    const args = session.query.mock.calls[3]?.[1] ?? [];
    const [first, second] = args;
    expect(first === target ? second : first).toBeTypeOf('string');
    expect(JSON.parse(String(first === target ? second : first))).toEqual(
      input
    );
    expect(session.dispose.mock.calls).toEqual([['reuse']]);
  });

  it('holds invalid canonical IDs and non-exact scopes before acquisition', async () => {
    const acquire = vi.fn<Acquire>(async () => null);
    const executor = createJumiaWebStockLifecycleExecutor(acquire);
    const signal = new AbortController().signal;
    const getter = vi.fn(() => scope.familyId);
    const accessorScope = Object.defineProperty({ ...scope }, 'familyId', {
      get: getter,
    });
    const invalidInputs = [
      ...[
        '00000000-0000-0000-0000-000000000000',
        'ffffffff-ffff-ffff-ffff-ffffffffffff',
        '00000000-0000-4000-8000-00000000000A',
        '0000000000004000800000000000000a',
      ].map((id) => [scope, id] as const),
      [{ ...scope, grantRevision: '01' }, target] as const,
      [{ ...scope, shopId: 'not-a-shop' }, target] as const,
      [{ ...scope, role: 'other' }, target] as const,
      [{ ...scope, [Symbol('extra')]: true }, target] as const,
      [accessorScope, target] as const,
    ];
    for (const [input, id] of invalidInputs) {
      expect(await reader.read(executor, input, id, signal)).toBeNull();
    }
    expect(getter).not.toHaveBeenCalled();
    expect(acquire).not.toHaveBeenCalled();
  });

  it('recognizes only exact SQL NULL as committed denial', async () => {
    const session = fixture({
      select: async () => ({ command: 'SELECT', rows: [{ result: null }] }),
    });
    expect(await readFrom(session)).toEqual(reader.denial);
    expect(session.query.mock.calls.at(-1)).toEqual(['COMMIT', undefined]);
    expect(session.dispose.mock.calls).toEqual([['reuse']]);
  });

  it.each([
    { command: 'UPDATE', rows: [{ result: projected }] },
    { command: 'SELECT', rows: [] },
    { command: 'SELECT', rows: [{ other: projected }] },
    { command: 'SELECT', rows: [{ result: projected, extra: 1 }] },
    { command: 'SELECT', rows: [{ result: projected }, { result: null }] },
    { command: 'SELECT', rows: [{ result: [] }] },
    { command: 'SELECT', rows: [{ result: true }] },
    { command: 'SELECT', rows: [{ result: new Date(0) }] },
    {
      command: 'SELECT',
      rows: [
        {
          get result() {
            return projected;
          },
        },
      ],
    },
  ])('discards a malformed result without a subsequent statement (%#)', async (result) => {
    const session = fixture({ select: async () => result });
    expect(await readFrom(session)).toBeNull();
    expect(session.query.mock.calls.map(([sql]) => sql)).toEqual([
      begin,
      durability,
      'SHOW fsync',
      reader.sql,
    ]);
    expect(session.dispose.mock.calls).toEqual([['discard']]);
  });

  it('withholds the scalar through native commit and synchronous release', async () => {
    const committing = Promise.withResolvers<void>();
    const commit = Promise.withResolvers<void>();
    const completion = vi.fn();
    const session = fixture({
      beforeCommit: () => {
        committing.resolve();
        return commit.promise;
      },
      release: () => {
        expect(completion).not.toHaveBeenCalled();
        expect(session.getTransactionStatus()).toBe('I');
        return true;
      },
    });
    const pending = readFrom(session).then(completion);
    await committing.promise;
    expect(completion).not.toHaveBeenCalled();
    expect(session.dispose).not.toHaveBeenCalled();
    commit.resolve();
    await pending;
    expect(completion.mock.calls).toEqual([[reader.result]]);
    expect(session.dispose.mock.calls).toEqual([['reuse']]);
  });

  it.each([
    'late',
    'refused',
    'throws',
  ] as const)('withholds a committed scalar if release is %s', async (failure) => {
    const release = Promise.withResolvers<boolean>();
    const session = fixture({
      release: () => {
        if (failure === 'throws') throw new Error('release failed');
        return failure === 'late' ? release.promise : false;
      },
    });
    expect(await readFrom(session)).toBeNull();
    release.resolve(true);
    expect(session.dispose.mock.calls).toEqual([['reuse']]);
  });

  it('discards an acquisition that arrives after cancellation without querying', async () => {
    const acquire = Promise.withResolvers<ReturnType<typeof fixture>>();
    const session = fixture();
    const controller = new AbortController();
    const pending = reader.read(
      createJumiaWebStockLifecycleExecutor(() => acquire.promise),
      scope,
      target,
      controller.signal
    );
    controller.abort();
    expect(await pending).toBeNull();
    acquire.resolve(session);
    await acquire.promise;
    expect(session.query).not.toHaveBeenCalled();
    expect(session.dispose.mock.calls).toEqual([['discard']]);
  });

  it('discards during cancellation before native commit settles', async () => {
    const committing = Promise.withResolvers<void>();
    const commit = Promise.withResolvers<void>();
    const session = fixture({
      beforeCommit: () => {
        committing.resolve();
        return commit.promise;
      },
    });
    const controller = new AbortController();
    const pending = readFrom(session, controller.signal);
    await committing.promise;
    controller.abort();
    expect(await pending).toBeNull();
    commit.resolve();
    await commit.promise;
    expect(session.dispose.mock.calls).toEqual([['discard']]);
  });
});

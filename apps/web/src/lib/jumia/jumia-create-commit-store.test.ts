import { describe, expect, it, vi } from 'vitest';
import { createJumiaCreateCommitStore } from './jumia-create-commit-store';
import type { JumiaCreateCommitFrame } from './jumia-create-product-transport';

function frame(): JumiaCreateCommitFrame {
  return {
    scope: {
      environment: 'staging',
      merchantId: '10101010-1111-4111-8111-222222222222',
      integrationId: '20202020-1111-4111-8111-222222222222',
      authorizationId: '30303030-1111-4111-8111-222222222222',
      shopId: '40404040-1111-4111-8111-222222222222',
      grantRevision: '4',
      countryCode: 'NG',
      localCurrency: 'NGN',
      businessClientCode: 'NG-A',
    },
    attemptId: '50505050-1111-4111-8111-222222222222',
    proofId: '60606060-1111-4111-8111-222222222222',
    batchId: '70707070-1111-4111-8111-222222222222',
    feedGroupId: '80808080-1111-4111-8111-222222222222',
    epochId: '90909090-1111-4111-8111-222222222222',
    attributeSetId: '12121212-1111-4111-8111-222222222222',
    requestFingerprint: 'a'.repeat(64),
    sourceDigest: 'b'.repeat(64),
    wireSha256: 'c'.repeat(64),
    categoryCode: 27,
    sellerSkus: ['NG-A', 'NG-B'],
    expiresAt: Date.now() + 10_000,
    dispatchBefore: Date.now() + 250,
  };
}

const sql =
  'SELECT jumia_create_private.commit_create_attempt($1::jsonb) AS receipt';
const finalizeSql =
  'SELECT jumia_create_private.finalize_create_groups($1::uuid,$2::uuid,$3::jsonb) AS receipt';
function harness() {
  const controller = new AbortController();
  const input = frame();
  const provisional = { status: 'provisional', frame: structuredClone(input) };
  let state: 'I' | 'T' = 'I';
  const responses = new Map<string, { command: string; rows: unknown[] }>([
    [
      'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE',
      { command: 'BEGIN', rows: [] },
    ],
    ["SET LOCAL synchronous_commit = 'on'", { command: 'SET', rows: [] }],
    ['SHOW fsync', { command: 'SHOW', rows: [{ fsync: 'on' }] }],
    [sql, { command: 'SELECT', rows: [{ receipt: provisional }] }],
    ['COMMIT', { command: 'COMMIT', rows: [] }],
    ['ROLLBACK', { command: 'ROLLBACK', rows: [] }],
  ]);
  const query = vi.fn(async (text: string, _values?: unknown[]) => {
    const response = responses.get(text);
    if (!response) throw new Error('unexpected statement');
    state = text === 'COMMIT' || text === 'ROLLBACK' ? 'I' : 'T';
    return response;
  });
  const session = {
    query,
    getTransactionStatus: vi.fn((): 'I' | 'T' => state),
    dispose: vi.fn((_mode: 'discard' | 'reuse') => true),
  };
  const acquire = vi.fn(async (_signal: AbortSignal) => session);
  const store = createJumiaCreateCommitStore(acquire);
  return {
    store,
    run: () => store.commit(input, controller.signal),
    controller,
    session,
    responses,
    acquire,
    input,
    provisional,
  };
}

function finalizationHarness(stale = false) {
  const h = harness();
  const { attemptId: _nonce, dispatchBefore: _deadline, ...base } = h.input;
  const frame = stale ? { ...base, sourceDigest: 'd'.repeat(64) } : base;
  const packs = [
    {
      attributeSetId: base.attributeSetId,
      categoryCode: base.categoryCode,
      businessClientCode: base.scope.businessClientCode,
      wireBody: '{}',
    },
  ];
  h.responses.set(finalizeSql, {
    command: 'SELECT',
    rows: [{ receipt: [frame] }],
  });
  const verify = vi.fn(
    (_frames: unknown) => h.session.getTransactionStatus() === 'T' && !stale
  );
  const finalize = () =>
    h.store.finalize(
      base.batchId,
      base.proofId,
      packs,
      h.controller.signal,
      verify
    );
  return { ...h, base, frame, packs, verify, finalize };
}

describe('durable create dispatch acknowledgement', () => {
  it('wraps finalized frames only after the trusted transaction commits', async () => {
    const h = finalizationHarness();
    expect(await h.finalize()).toEqual({
      status: 'committed',
      frames: [h.base],
    });
    expect(h.verify).toHaveBeenCalledExactlyOnceWith([h.frame]);
    expect(h.session.query).toHaveBeenCalledWith(finalizeSql, [
      h.base.batchId,
      h.base.proofId,
      JSON.stringify(h.packs),
    ]);
    h.responses.delete('COMMIT');
    expect(await h.finalize()).toBeNull();
  });
  it('discards a non-matching provisional finalization while the transaction is open', async () => {
    const h = finalizationHarness(true);
    expect(await h.finalize()).toBeNull();
    expect(h.verify).toHaveBeenCalledExactlyOnceWith([h.frame]);
    expect(h.session.query).not.toHaveBeenCalledWith('COMMIT');
    expect(h.session.dispose.mock.calls).toEqual([['discard']]);
  });
  it.each([
    true,
    false,
  ])('durably records the receipt result %s, including a conflict hold', async (outcome) => {
    const h = harness();
    const statement =
      'SELECT jumia_create_private.record_create_receipt($1::jsonb,$2::uuid) AS receipt';
    const feedId = 'ba051d31-a984-49ae-a508-c34fdacfec39';
    h.responses.set(statement, {
      command: 'SELECT',
      rows: [{ receipt: outcome }],
    });
    expect(await h.store.record(h.input, feedId, h.controller.signal)).toBe(
      outcome
    );
    expect(h.session.query).toHaveBeenCalledWith(statement, [
      JSON.stringify(h.input),
      feedId,
    ]);
    expect(h.session.query).toHaveBeenLastCalledWith('COMMIT');
    expect(h.session.dispose.mock.calls).toEqual([['reuse']]);
  });
  it('never promotes a successful statement to a durable feed receipt on lost commit', async () => {
    const h = harness();
    h.responses.set(
      'SELECT jumia_create_private.record_create_receipt($1::jsonb,$2::uuid) AS receipt',
      { command: 'SELECT', rows: [{ receipt: true }] }
    );
    h.responses.delete('COMMIT');
    expect(
      await h.store.record(
        h.input,
        'ba051d31-a984-49ae-a508-c34fdacfec39',
        h.controller.signal
      )
    ).toBeNull();
    expect(h.session.dispose.mock.calls).toEqual([['discard']]);
  });
  it('sends one exact frame and waits for COMMIT and idle session release before granting', async () => {
    const h = harness();
    const pending = Promise.withResolvers<void>();
    const reached = Promise.withResolvers<void>();
    const run = h.session.query.getMockImplementation();
    if (!run) throw new Error();
    h.session.query.mockImplementation(async (text, args) => {
      if (text === 'COMMIT') {
        reached.resolve();
        await pending.promise;
      }
      return run(text, args);
    });
    const result = h.run();
    await reached.promise;
    expect(h.session.dispose).not.toHaveBeenCalled();
    expect(h.session.query.mock.calls.map(([text]) => text)).toEqual(
      [...h.responses.keys()].slice(0, 5)
    );
    expect(h.session.query).toHaveBeenCalledWith(sql, [
      JSON.stringify(h.input),
    ]);
    pending.resolve();
    expect(await result).toEqual({ status: 'committed', frame: h.input });
    expect(h.session.dispose.mock.calls).toEqual([['reuse']]);
  });
  it.each([
    'fsync off',
    'wrong scope',
    'changed order',
    'premature status',
    'extra row',
    'lost commit',
    'rollback',
    'not idle',
    'release failure',
    'aborted commit',
  ])('refuses %s without replay', async (fault) => {
    const h = harness();
    switch (fault) {
      case 'fsync off':
        h.responses.set('SHOW fsync', {
          command: 'SHOW',
          rows: [{ fsync: 'off' }],
        });
        break;
      case 'wrong scope':
        h.provisional.frame = {
          ...h.input,
          scope: { ...h.input.scope, grantRevision: '1' },
        };
        break;
      case 'changed order':
        h.provisional.frame = { ...h.input, sellerSkus: ['NG-B', 'NG-A'] };
        break;
      case 'premature status':
        h.provisional.status = 'committed';
        break;
      case 'extra row':
        h.responses.set(sql, {
          command: 'SELECT',
          rows: [{ receipt: h.provisional }, { receipt: h.provisional }],
        });
        break;
      case 'lost commit':
        h.responses.delete('COMMIT');
        break;
      case 'rollback':
        h.responses.set('COMMIT', { command: 'ROLLBACK', rows: [] });
        break;
      case 'not idle':
        h.session.getTransactionStatus
          .mockReturnValueOnce('I')
          .mockReturnValue('T');
        break;
      case 'release failure':
        h.session.dispose.mockReturnValue(false);
        break;
      case 'aborted commit': {
        const run = h.session.query.getMockImplementation();
        if (!run) throw new Error();
        h.session.query.mockImplementation((text, args) => {
          if (text !== 'COMMIT') return run(text, args);
          h.controller.abort();
          return new Promise(() => {});
        });
        break;
      }
    }
    expect(await h.run()).toBeNull();
    expect(h.acquire).toHaveBeenCalledOnce();
    expect(h.session.dispose.mock.calls).toEqual([
      [fault === 'release failure' ? 'reuse' : 'discard'],
    ]);
    const calls = h.session.query.mock.calls.map(([text]) => text);
    expect(calls.filter((text) => text === sql)).toHaveLength(
      fault === 'fsync off' ? 0 : 1
    );
    expect(calls.filter((text) => text === 'COMMIT')).toHaveLength(
      [
        'lost commit',
        'rollback',
        'not idle',
        'release failure',
        'aborted commit',
      ].includes(fault)
        ? 1
        : 0
    );
  });
  it('rolls back a refused claim and never treats a prior attempt as a new grant', async () => {
    const h = harness();
    h.responses.set(sql, { command: 'SELECT', rows: [{ receipt: null }] });
    expect(await h.run()).toBeNull();
    expect(h.session.query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(h.session.dispose.mock.calls).toEqual([['reuse']]);
  });
  it('discards an acquisition that finishes after cancellation', async () => {
    const h = harness();
    const pending = Promise.withResolvers<typeof h.session>();
    h.acquire.mockReturnValue(pending.promise);
    const result = h.run();
    h.controller.abort();
    expect(await result).toBeNull();
    pending.resolve(h.session);
    await pending.promise;
    expect(h.session.query).not.toHaveBeenCalled();
    expect(h.session.dispose.mock.calls).toEqual([['discard']]);
  });
});

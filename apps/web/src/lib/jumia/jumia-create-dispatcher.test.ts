import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { makeJumiaCreateDispatcher } from './jumia-create-dispatcher';
import { fixture, id, NOW } from './jumia-create-prepare.test-fixtures';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));
const send = vi.mocked(sendJumiaSingleHttpsAttempt);
beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  send.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
});

function setup(
  fault?:
    | 'finalize'
    | 'claim'
    | 'record'
    | 'conflict'
    | 'network'
    | 'proof'
    | 'case'
    | 'client'
    | 'stale epoch'
    | 'stale revision'
    | 'stale source'
) {
  const { selection, committed } = fixture();
  const scheduled = {
    ...selection,
    epochId: fault === 'stale epoch' ? id(78) : selection.epochId,
    sourceDigest:
      fault === 'stale source' ? 'b'.repeat(64) : selection.sourceDigest,
    scope: {
      ...selection.scope,
      grantRevision:
        fault === 'stale revision' ? '1' : selection.scope.grantRevision,
    },
  };
  const events: string[] = [];
  const claimed = new Set<string>();
  const receipts: string[] = [];
  let finalized = false;
  let current: string | undefined;
  const acquire = async () => {
    let status: 'I' | 'T' = 'I';
    let operation = '';
    return {
      dispose: () => true,
      getTransactionStatus: () => status,
      async query(sql: string, values?: unknown[]) {
        const command = sql.split(' ')[0];
        if (command === 'BEGIN') status = 'T';
        if (command === 'COMMIT' || command === 'ROLLBACK') {
          status = 'I';
          events.push(`${command}:${operation}`);
          if (command === 'COMMIT' && operation === 'finalize')
            finalized = true;
          if (fault === operation) throw new Error('Lost SQL reply');
        }
        if (command === 'SHOW') return { command, rows: [{ fsync: 'on' }] };
        if (command !== 'SELECT') return { command, rows: [] };
        let receipt: unknown = null;
        if (sql.includes('finalize_create_groups')) {
          operation = 'finalize';
          if (!finalized) {
            receipt = committed(JSON.parse(String(values?.[2]))).frames;
          }
        } else if (sql.includes('commit_create_attempt')) {
          operation = 'claim';
          const frame = JSON.parse(String(values?.[0]));
          if (!claimed.has(frame.feedGroupId)) {
            claimed.add(frame.feedGroupId);
            current = String(values?.[0]);
            receipt = { status: 'provisional', frame };
          }
        } else if (sql.includes('record_create_receipt')) {
          operation = 'record';
          if (values?.[0] !== current)
            throw new Error('Wrong original attempt');
          receipts.push(String(values?.[1]));
          receipt = fault !== 'conflict';
        } else throw new Error('Unexpected SQL');
        return { command, rows: [{ receipt }] };
      },
    };
  };
  send.mockImplementation(async (_url, options) => {
    events.push(String(options.method));
    if (fault === 'network') throw new Error('Lost provider reply');
    return Response.json(
      {
        feedId:
          fault === 'case'
            ? 'BA051D31-A984-49AE-A508-C34FDACFEC39'
            : id(80 + claimed.size),
      },
      { status: 201 }
    );
  });
  const run = (correctedSnapshot = false) =>
    makeJumiaCreateDispatcher(acquire, async () => ({
      scope: selection.scope,
      proofId: fault === 'proof' ? id(80) : selection.proofId,
      expiresAt: NOW + 10_000,
      accessToken: 'synthetic',
      activeBusinessClientCodes:
        fault === 'client'
          ? (Object.assign({
              0: 'NG-RETAIL',
              length: 1,
            }) as unknown as string[])
          : ['NG-RETAIL'],
    }))(
      correctedSnapshot ? selection : scheduled,
      new AbortController().signal
    );
  return { run, events, receipts };
}

it('binds canonical groups, claims and observed feed IDs in order without replay', async () => {
  const h = setup();
  expect(await h.run()).toBe('recorded');
  expect(h.events).toEqual([
    'COMMIT:finalize',
    'COMMIT:claim',
    'POST',
    'COMMIT:record',
    'COMMIT:claim',
    'POST',
    'COMMIT:record',
  ]);
  expect(h.receipts).toEqual([id(81), id(82)]);
  expect(await h.run()).toBe('held');
  expect(send).toHaveBeenCalledTimes(2);
});

it.each([
  'stale epoch',
  'stale revision',
  'stale source',
] as const)('keeps exact-SKU finalization uncommitted on a %s so the corrected snapshot can proceed', async (fault) => {
  const h = setup(fault);
  expect(await h.run()).toBe('held');
  expect(h.events).not.toContain('COMMIT:finalize');
  expect(send).not.toHaveBeenCalled();

  expect(await h.run(true)).toBe('recorded');
  expect(h.events.filter((event) => event === 'COMMIT:finalize')).toHaveLength(
    1
  );
  expect(send).toHaveBeenCalledTimes(2);
});
it.each([
  'finalize',
  'claim',
  'proof',
  'client',
] as const)('never sends after failed %s', async (fault) => {
  const h = setup(fault);
  expect(await h.run()).toBe('held');
  expect(send).not.toHaveBeenCalled();
  if (fault === 'claim') expect(h.events).toContain('COMMIT:claim');
});
it.each([
  'record',
  'conflict',
  'network',
  'case',
] as const)('does not issue another POST after %s uncertainty', async (fault) => {
  const h = setup(fault);
  expect(await h.run()).toBe('held');
  expect(await h.run()).toBe('held');
  expect(send).toHaveBeenCalledOnce();
  expect(h.receipts).toEqual(
    ['network', 'case'].includes(fault) ? [] : [id(81)]
  );
});

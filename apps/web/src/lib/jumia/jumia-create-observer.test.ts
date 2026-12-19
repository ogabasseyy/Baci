import { setImmediate } from 'node:timers/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { makeJumiaCreateObserver } from './jumia-create-observer';
import { feed, work } from './jumia-create-settlement.test-fixtures';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));
const send = vi.mocked(sendJumiaSingleHttpsAttempt);
type Credential = NonNullable<
  Awaited<ReturnType<Parameters<typeof makeJumiaCreateObserver>[1]>>
>;
beforeEach(() => {
  send.mockReset();
});
afterEach(() => vi.useRealTimers());

function fixture(
  fault?: 'receipt' | 'reserve' | 'revision' | 'expired' | 'save' | 'scope',
  readCredential?: (credential: Credential) => Promise<Credential>,
  reserveCommit?: () => Promise<void>
) {
  const source = work();
  const events: string[] = [];
  const signal = new AbortController().signal;
  const acquire = async () => {
    let state: 'I' | 'T' = 'I';
    let operation = '';
    return {
      getTransactionStatus: () => state,
      dispose: (mode: 'discard' | 'reuse') => {
        events.push(mode);
        return true;
      },
      async query(text: string, args?: unknown[]) {
        const command = text.split(' ')[0];
        if (command === 'BEGIN') state = 'T';
        if (command === 'COMMIT' || command === 'ROLLBACK') {
          state = 'I';
          events.push(`${command}:${operation}`);
          if (fault === operation) throw new Error('lost response');
          if (command === 'COMMIT' && operation === 'reserve')
            await reserveCommit?.();
        }
        if (command === 'SHOW') return { command, rows: [{ fsync: 'on' }] };
        if (command !== 'SELECT') return { command, rows: [] };
        let receipt: unknown;
        if (
          text ===
          'SELECT jumia_create_private.load_create_settlement($1::uuid) AS receipt'
        ) {
          operation = 'load';
          expect(args).toEqual([source.attemptId]);
          receipt =
            fault === 'receipt'
              ? { ...source, attemptId: source.feedId }
              : source;
        } else if (
          text ===
          'SELECT jumia_create_private.reserve_create_settlement_read($1::jsonb,$2::jsonb) AS receipt'
        ) {
          operation = 'reserve';
          expect(JSON.parse(String(args?.[0]))).toEqual(source);
          expect(args?.[1]).toBe('{"kind":"feed"}');
          receipt = {
            work: {
              ...source,
              checkpoint: {
                ...source.checkpoint,
                spent: 1,
                revision: fault === 'revision' ? 0 : 1,
              },
            },
            read: { kind: 'feed' },
            readUntil: Date.now() + (fault === 'expired' ? -100 : 8000),
          };
        } else if (
          text ===
          'SELECT jumia_create_private.complete_create_settlement_read($1::jsonb,$2::jsonb,$3::jsonb) AS receipt'
        ) {
          operation = 'save';
          expect(JSON.parse(String(args?.[2]))).toMatchObject({
            kind: 'feed',
            feedId: source.feedId,
            total: 2,
            failed: 2,
          });
          expect(JSON.parse(String(args?.[1]))).toMatchObject({
            stage: 'finished',
            revision: 2,
          });
          receipt = {
            attemptId: source.attemptId,
            feedId: source.feedId,
            generation: source.generation,
            revision: 2,
          };
        } else throw new Error('unexpected SQL');
        return { command, rows: [{ receipt }] };
      },
    };
  };
  const observe = makeJumiaCreateObserver(acquire, async () => {
    const credential: Credential = {
      scope: { ...source.scope, grantRevision: fault === 'scope' ? '8' : '7' },
      accessToken: 'synthetic',
      activeBusinessClientCodes: [source.scope.businessClientCode],
      expiresAt: source.expiresAt,
    };
    return readCredential ? readCredential(credential) : credential;
  });
  send.mockImplementation(async (url, opts) => {
    events.push(String(opts.method));
    expect(url).toBe(
      `https://vendor-api-staging.jumia.com/feeds/${source.feedId}`
    );
    const response = Response.json(
      feed(['FAILED', 'FAILED'], { status: 'FAILED' }).body
    );
    Object.defineProperty(response, 'url', { value: url });
    return response;
  });
  return {
    run: (bounded = signal, expected?: Parameters<typeof observe>[2]) =>
      observe(source.attemptId, bounded, expected),
    events,
  };
}
it('charges and commits the exact reservation before one GET and persists only its bounded evidence', async () => {
  const h = fixture();
  expect(await h.run(), h.events.join(',')).toBe('finished');
  expect(h.events).toEqual([
    'COMMIT:load',
    'reuse',
    'COMMIT:reserve',
    'reuse',
    'GET',
    'COMMIT:save',
    'reuse',
  ]);
  expect(send).toHaveBeenCalledOnce();
});
it('holds an expected reconciliation scope without a finite read lease', async () => {
  const h = fixture();
  const source = work();
  expect(
    await h.run(undefined, {
      merchantId: source.scope.merchantId,
      batchId: source.batchId,
      feedId: source.feedId,
      leaseDeadline: Number.POSITIVE_INFINITY,
    })
  ).toBe('held');
  expect(h.events).toEqual([]);
  expect(send).not.toHaveBeenCalled();
});

it.each(['batch', 'revision'])('holds mismatched %s at load', async (fault) => {
  const credential = vi.fn((value: Credential) => Promise.resolve(value));
  const h = fixture(undefined, credential);
  const source = work();
  expect(
    await h.run(undefined, {
      merchantId: source.scope.merchantId,
      batchId: fault === 'batch' ? source.attemptId : source.batchId,
      feedId: source.feedId,
      leaseDeadline: source.expiresAt,
      ...(fault === 'revision'
        ? { scope: { ...source.scope, grantRevision: '8' } }
        : {}),
    })
  ).toBe('held');
  expect(h.events).toEqual(['discard']);
  expect(credential).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});
it.each([
  'receipt',
  'reserve',
  'revision',
  'expired',
  'scope',
] as const)('cannot read with an untrusted or uncommitted %s', async (fault) => {
  const h = fixture(fault);
  expect(await h.run()).toBe('held');
  expect(send).not.toHaveBeenCalled();
});
it('cannot treat lost settlement commit as finished, never re-reads in step', async () => {
  const h = fixture('save');
  expect(await h.run()).toBe('held');
  expect(send).toHaveBeenCalledOnce();
  expect(h.events.slice(-2)).toEqual(['COMMIT:save', 'discard']);
});

it('spends a positively committed reservation without refund or GET once 250ms has elapsed', async () => {
  vi.useFakeTimers();
  const reserved = Promise.withResolvers<void>();
  const committed = Promise.withResolvers<void>();
  const h = fixture(undefined, undefined, () => {
    reserved.resolve();
    return committed.promise;
  });
  const observed = h.run();
  await reserved.promise;
  vi.advanceTimersByTime(250);
  vi.setSystemTime(Date.now() - 1000);
  committed.resolve();
  expect(await observed).toBe('held');
  expect(h.events).toEqual(['COMMIT:load', 'reuse', 'COMMIT:reserve', 'reuse']);
  expect(send).not.toHaveBeenCalled();
});

it('accepts complete body evidence after a timely GET exceeds the handoff deadline', async () => {
  vi.useFakeTimers();
  const h = fixture();
  const bytes = new TextEncoder().encode(
    JSON.stringify(feed(['FAILED', 'FAILED'], { status: 'FAILED' }).body)
  );
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      setTimeout(() => {
        controller.enqueue(bytes);
        controller.close();
      }, 500);
    },
  });
  send.mockImplementationOnce(async (url) =>
    Object.defineProperty(new Response(body), 'url', { value: url })
  );
  const observed = h.run();
  await vi.advanceTimersByTimeAsync(500);
  expect(await observed).toBe('finished');
  expect(send).toHaveBeenCalledOnce();
  expect(h.events).toContain('COMMIT:save');
});

it.each([
  '',
  'bad\r\nbearer',
  'a'.repeat(8193),
])('does not reserve quota for an invalid bearer', async (accessToken) => {
  const h = fixture(undefined, async (credential) => ({
    ...credential,
    accessToken,
  }));
  expect(await h.run()).toBe('held');
  expect(h.events).toEqual(['COMMIT:load', 'reuse']);
  expect(send).not.toHaveBeenCalled();
});

it('returns held on caller cancellation even if credential acquisition never resolves', async () => {
  const started = Promise.withResolvers<void>();
  const never = Promise.withResolvers<Credential>();
  const h = fixture(undefined, () => {
    started.resolve();
    return never.promise;
  });
  const caller = new AbortController();
  const completed = vi.fn();
  void h.run(caller.signal).then(completed);
  await started.promise;

  caller.abort();
  await setImmediate();

  expect(completed).toHaveBeenCalledExactlyOnceWith('held');
  expect(h.events).toEqual(['COMMIT:load', 'reuse']);
  expect(send).not.toHaveBeenCalled();
});

it('returns held at the bounded deadline and ignores a valid credential arriving later', async () => {
  const stop = new AbortController();
  const ttl = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(stop.signal);
  try {
    const started = Promise.withResolvers<Credential>();
    const late = Promise.withResolvers<Credential>();
    const h = fixture(undefined, (credential) => {
      started.resolve(credential);
      return late.promise;
    });
    const completed = vi.fn();
    void h.run().then(completed);
    const credential = await started.promise;

    stop.abort();
    await setImmediate();
    expect(completed).toHaveBeenCalledExactlyOnceWith('held');

    late.resolve(credential);
    await setImmediate();
    expect(h.events).toEqual(['COMMIT:load', 'reuse']);
    expect(send).not.toHaveBeenCalled();
  } finally {
    ttl.mockRestore();
  }
});

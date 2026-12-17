import { describe, expect, it, vi } from 'vitest';
import { projectJumiaHistoryLifecycle } from './jumia-history-lifecycle';
import {
  type JumiaHistoryPageReadRequest as Request,
  stepJumiaHistoryObservation,
} from './jumia-history-observation';
import {
  client,
  expected,
  listing,
  options,
  page,
  result,
  unavailable,
  variation,
} from './jumia-history-observation.test-fixtures';

describe('stepJumiaHistoryObservation', () => {
  it('retains exact filters, spends one physical permit per attempt, and resumes only from accepted progress', async () => {
    const opaque = ' next +/=% ';
    const first = options(async (request) => {
      expect(request.query).toEqual({
        shopId: expected.shopId,
        sellerSku: expected.sellerSku,
        cursor: null,
      });
      for (let attempt = 0; attempt < 9; attempt++)
        expect(request.admitGet()).not.toBeNull();
      return result(page([listing()], opaque), request.admitGet());
    });
    const partial = await stepJumiaHistoryObservation(first);
    expect(partial).toMatchObject({
      kind: 'incomplete',
      evidence: 'Saved, unverified',
      progress: { cursor: opaque },
    });
    expect(partial).not.toHaveProperty('live');
    if (partial.kind !== 'incomplete') throw new Error('expected checkpoint');

    const readPage = vi.fn(async (request: Request) => {
      expect(request.query).toEqual({
        shopId: expected.shopId,
        sellerSku: expected.sellerSku,
        cursor: opaque,
      });
      return result(page(), request.admitGet());
    });
    const next = {
      ...options(readPage),
      resume: {
        expectedCursor: opaque,
        savedProgress: JSON.parse(JSON.stringify(partial.progress)),
      },
    };
    expect(
      await stepJumiaHistoryObservation({
        ...next,
        resume: { ...next.resume, expectedCursor: 'different' },
      })
    ).toMatchObject(unavailable);
    expect(
      await stepJumiaHistoryObservation({
        ...next,
        expected: { ...expected, countryCode: 'EG' },
      })
    ).toMatchObject(unavailable);
    expect(
      await stepJumiaHistoryObservation({
        ...next,
        resume: {
          ...next.resume,
          savedProgress: {
            ...partial.progress,
            url: 'https://example.invalid/',
          },
        },
      })
    ).toMatchObject(unavailable);
    expect(readPage).not.toHaveBeenCalled();
    expect(await stepJumiaHistoryObservation(next)).toMatchObject({
      kind: 'complete',
      evidence: 'Fresh exact listing',
      live: true,
    });
    expect(readPage).toHaveBeenCalledTimes(1);

    const duplicateRead = vi.fn(async ({ admitGet }: Request) => {
      return result(page([listing('INACTIVE', false)]), admitGet());
    });
    expect(
      await stepJumiaHistoryObservation({ ...next, readPage: duplicateRead })
    ).toMatchObject(unavailable);
    expect(duplicateRead).toHaveBeenCalledTimes(1);
  });

  it.each([
    'duplicate-product',
    'alias-variation',
    'competing-sku',
    'repeated-cursor',
  ] as const)('rejects the complete scan for %s across pages', async (problem) => {
    const cursors: (string | null)[] = [];
    const first = listing();
    const second = {
      ...listing('INACTIVE', false),
      id:
        problem === 'duplicate-product'
          ? first.id.toUpperCase()
          : '20000000-0000-4000-8000-000000000002',
      variations: [
        {
          ...variation,
          id:
            problem === 'alias-variation'
              ? variation.id.toUpperCase()
              : '10000000-0000-4000-8000-000000000001',
          sellerSku:
            problem === 'competing-sku' ? variation.sellerSku : 'other-sku',
        },
      ],
    };
    const observation = await stepJumiaHistoryObservation(
      options(async ({ query, admitGet }) => {
        const permit = admitGet();
        cursors.push(query.cursor);
        if (query.cursor === null)
          return result(page([first], 'token'), permit);
        return result(
          problem === 'repeated-cursor' ? page([], 'token') : page([second]),
          permit
        );
      })
    );
    expect(observation).toMatchObject(unavailable);
    expect(observation).not.toHaveProperty('live');
    expect(cursors).toEqual([null, 'token']);
  });

  it.each([
    ['ACTIVE', true, 'APPROVED', true, true],
    ['ACTIVE', false, 'APPROVED', true, false],
    ['INACTIVE', true, 'APPROVED', true, false],
    ['ACTIVE', true, 'PENDING', true, false],
    ['ACTIVE', true, 'APPROVED', false, false],
  ])('reports Live only with exact independent evidence (%s, %s, %s, created=%s)', async (status, visible, qc, knownCreatedProduct, live) => {
    const body = page([listing(status, visible, qc)]);
    const observation = await stepJumiaHistoryObservation({
      ...options(async ({ admitGet }) => {
        return result(body, admitGet());
      }),
      knownCreatedProduct,
    });
    expect(projectJumiaHistoryLifecycle(body, expected)).toMatchObject({
      kind: 'matched',
      evidence: 'Saved, unverified',
    });
    expect(observation).toMatchObject({
      kind: 'complete',
      evidence: 'Fresh exact listing',
      live,
    });
  });

  it('does not borrow approval or visibility from a different returned business client', async () => {
    const observation = await stepJumiaHistoryObservation(
      options(async ({ admitGet }) => {
        return result(
          page([listing('ACTIVE', true, 'APPROVED', 'wrong-client')]),
          admitGet()
        );
      })
    );
    expect(observation).toMatchObject({
      kind: 'complete',
      evidence: 'Saved, unverified',
      live: false,
    });
  });

  it('does not start an eleventh physical GET or accept a page without admission', async () => {
    const attempts: boolean[] = [];
    expect(
      await stepJumiaHistoryObservation(
        options(async ({ admitGet }) => {
          for (let i = 0; i < 11; i++) attempts.push(Boolean(admitGet()));
          return result(page([listing()]));
        })
      )
    ).toMatchObject(unavailable);
    expect(attempts).toEqual([...Array(10).fill(true), false]);
    expect(
      await stepJumiaHistoryObservation(
        options(async () => result(page([listing()])))
      )
    ).toMatchObject(unavailable);
  });

  it('fails closed after the cumulative page cap rather than resuming forever', async () => {
    let sent = 0;
    const args = options(async ({ admitGet }) => {
      return result(page([], `token-${++sent}`), admitGet());
    });
    const partial = await stepJumiaHistoryObservation(args);
    expect(sent).toBe(10);
    if (partial.kind !== 'incomplete') throw new Error('expected checkpoint');
    expect(
      await stepJumiaHistoryObservation({
        ...args,
        resume: {
          expectedCursor: partial.progress.cursor,
          savedProgress: partial.progress,
        },
      })
    ).toMatchObject(unavailable);
    expect(sent).toBe(20);
  });

  it.each([
    'bytes',
    'rows',
    'malformed terminal',
  ] as const)('does not claim Live on exhausting %s', async (limit) => {
    const permits: boolean[] = [];
    const first = listing();
    const large = { ...first, providerExtra: 'a'.repeat(530_000) };
    const rows = {
      ...first,
      variations: [
        {
          ...variation,
          businessClients: Array.from({ length: 999 }, (_, i) => ({
            ...client,
            code: `code-${i}`,
          })),
        },
      ],
    };
    const observation = await stepJumiaHistoryObservation(
      options(async ({ admitGet, query }) => {
        const permit = admitGet();
        permits.push(Boolean(permit));
        if (limit === 'bytes' && query.cursor === null)
          return result(page([large], 'token'), permit);
        return result(
          limit === 'bytes'
            ? page([large])
            : limit === 'rows'
              ? page([rows])
              : { ...page([first]), nextToken: 'not-terminal' },
          permit
        );
      })
    );
    expect(observation).toMatchObject(unavailable);
    expect(permits).toEqual(limit === 'bytes' ? [true, true] : [true]);
  });

  it('fences an interrupted reader immediately and discards its late matching result', async () => {
    const caller = new AbortController();
    const late = Promise.withResolvers<ReturnType<typeof result>>();
    let request: Request | undefined;
    const operation = stepJumiaHistoryObservation({
      ...options((input) => {
        request = input;
        expect(input.admitGet()).not.toBeNull();
        return late.promise;
      }),
      signal: caller.signal,
    });
    expect(request).toBeDefined();
    caller.abort();
    expect(await operation).toMatchObject(unavailable);
    expect(request?.signal.aborted).toBe(true);
    expect(request?.admitGet()).toBeNull();
    late.resolve(result(page([listing()])));
  });

  it('rejects a terminal result arriving at or after the deadline even when the reader ignores abort', async () => {
    vi.useFakeTimers();
    try {
      const late = Promise.withResolvers<ReturnType<typeof result>>();
      const meteredBody = result(page([listing()]));
      const operation = stepJumiaHistoryObservation({
        ...options(({ admitGet }) => {
          expect(
            admitGet()?.consumeDecodedBytes(meteredBody.bytes.byteLength)
          ).toBe(true);
          return late.promise;
        }),
        deadline: Date.now() + 5,
      });
      vi.setSystemTime(Date.now() + 5);
      late.resolve(meteredBody);
      expect(await operation).toMatchObject(unavailable);
    } finally {
      vi.useRealTimers();
    }
  });
});

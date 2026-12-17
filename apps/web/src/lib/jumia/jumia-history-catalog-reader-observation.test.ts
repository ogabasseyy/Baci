import { describe, expect, it, vi } from 'vitest';
import { makeJumiaHistoryCatalogReader } from './jumia-history-catalog-reader';
import {
  binding,
  credential,
  ports,
  request,
  response,
} from './jumia-history-catalog-reader.test-fixtures';
import { stepJumiaHistoryObservation } from './jumia-history-observation';
import {
  listing,
  options,
  page,
  unavailable,
  variation,
} from './jumia-history-observation.test-fixtures';

const NEXT = 'opaque next+/=%';

describe('exact Jumia history transport and observation', () => {
  it.each([
    'duplicate product',
    'competing SKU',
  ] as const)('admits and meters both successful pages before rejecting %s', async (problem) => {
    const p = ports();
    p.readCredential.mockResolvedValueOnce(credential());
    p.readCredential.mockResolvedValueOnce(
      credential(request(NEXT).input.query)
    );
    const first = listing();
    const second = {
      ...listing('INACTIVE', false),
      id:
        problem === 'duplicate product'
          ? first.id.toUpperCase()
          : '20000000-0000-4000-8000-000000000002',
      variations: [
        {
          ...variation,
          id: '10000000-0000-4000-8000-000000000001',
          sellerSku:
            problem === 'duplicate product' ? 'other-sku' : variation.sellerSku,
        },
      ],
    };
    const bodies = [
      JSON.stringify(page([first], NEXT)),
      JSON.stringify(page([second])),
    ];
    p.sendOnce.mockImplementationOnce(async (url) => response(url, bodies[0]));
    p.sendOnce.mockImplementationOnce(async (url) => response(url, bodies[1]));
    const adapter = makeJumiaHistoryCatalogReader(binding(), p);
    const admissions = vi.fn();
    const charged = vi.fn();
    const run = options((input) =>
      adapter({
        ...input,
        admitGet: () => {
          const permit = input.admitGet();
          admissions(input.query.cursor, permit !== null);
          return (
            permit && {
              consumeDecodedBytes(size) {
                const accepted = permit.consumeDecodedBytes(size);
                charged(input.query.cursor, size, accepted);
                return accepted;
              },
            }
          );
        },
      })
    );

    expect(await stepJumiaHistoryObservation(run)).toEqual(unavailable);
    expect(admissions.mock.calls).toEqual([
      [null, true],
      [NEXT, true],
    ]);
    expect(charged.mock.calls).toEqual(
      bodies.map((body, i) => [
        i === 0 ? null : NEXT,
        new TextEncoder().encode(body).byteLength,
        true,
      ])
    );
    expect(p.consume).toHaveBeenCalledTimes(2);
    expect(
      p.sendOnce.mock.calls.map(([url]) =>
        new URL(url).searchParams.get('token')
      )
    ).toEqual([null, NEXT]);
  });

  it('rejects an exact saved checkpoint at its traversal expiry before asking for credential or quota', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-17T09:00:00.000Z'));
      const p = ports();
      for (let i = 0; i < 10; i++) {
        p.readCredential.mockResolvedValueOnce(
          credential(request(i === 0 ? null : `next-${i}`).input.query)
        );
        p.sendOnce.mockImplementationOnce(async (url) =>
          response(
            url,
            JSON.stringify(page(i === 0 ? [listing()] : [], `next-${i + 1}`))
          )
        );
      }
      const read = makeJumiaHistoryCatalogReader(binding(), p);
      const partial = await stepJumiaHistoryObservation(options(read));
      expect(partial).toMatchObject({
        kind: 'incomplete',
        progress: { cursor: 'next-10' },
      });
      if (partial.kind !== 'incomplete') throw new Error('expected checkpoint');
      expect(p.sendOnce).toHaveBeenCalledTimes(10);
      vi.setSystemTime(partial.progress.startedAt + 60_000);
      p.readCredential.mockClear();
      p.reserveQuota.mockClear();
      p.sendOnce.mockClear();

      expect(
        await stepJumiaHistoryObservation({
          ...options(read),
          resume: {
            expectedCursor: partial.progress.cursor,
            savedProgress: partial.progress,
          },
        })
      ).toEqual(unavailable);
      expect(p.readCredential).not.toHaveBeenCalled();
      expect(p.reserveQuota).not.toHaveBeenCalled();
      expect(p.sendOnce).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

import { describe, expect, it, vi } from 'vitest';
import { binding } from './jumia-history-catalog-reader.test-fixtures';
import type { JumiaHistoryPageReadRequest } from './jumia-history-observation';
import {
  expected,
  listing,
  page,
  result,
} from './jumia-history-observation.test-fixtures';
import { runJumiaHistoryRefreshStep } from './jumia-history-refresh-step';

const { merchantId } = binding();
const batchId = '60000000-0000-4000-8000-000000000006';
const refreshId = '70000000-0000-4000-8000-000000000007';
const itemId = '80000000-0000-4000-8000-000000000008';
const leaseId = '90000000-0000-4000-8000-000000000009';
const nextCursor = '10000000-0000-4000-8000-000000000001';
const scope = { merchantId, batchId, refreshId, cursor: null };
const authority = { ...binding(), scope: expected };

function options(paged: boolean) {
  let calls = 0;
  const readPage = vi.fn(({ admitGet }: JumiaHistoryPageReadRequest) =>
    Promise.resolve(
      result(
        paged ? page([], `page-${++calls}`) : page([listing()]),
        admitGet()
      )
    )
  );
  const ticket = {
    scope,
    itemId,
    leaseId,
    leaseExpiresAt: Date.now() + 12_000,
    authority,
    knownCreatedProduct: true,
    total: 15,
    checked: 0,
    failed: 0,
    progress: null,
  };
  const ports = {
    claim: vi.fn(async () => ticket),
    makeReadPage: vi.fn(() => readPage),
    commit: vi.fn(async (): Promise<string | false | null> => nextCursor),
  };
  return { ticket, ports, readPage, signal: new AbortController().signal };
}

describe('explicit Jumia history refresh step', () => {
  it('persists a completed page when the next read exhausts the read budget', async () => {
    vi.useFakeTimers();
    try {
      const { ticket, ports, readPage, signal } = options(true);
      readPage.mockImplementationOnce(({ admitGet }) =>
        Promise.resolve(result(page([], 'retained-page'), admitGet()))
      );
      readPage.mockImplementationOnce(({ admitGet }) => {
        expect(admitGet()?.consumeDecodedBytes(3)).toBe(true);
        return new Promise(() => {});
      });
      const step = runJumiaHistoryRefreshStep(scope, ports, signal);
      await vi.advanceTimersByTimeAsync(10_001);

      expect(await step).toMatchObject({
        checked: 0,
        failed: 0,
        nextCursor,
        complete: false,
      });
      expect(ports.commit).toHaveBeenCalledWith(
        ticket,
        expect.objectContaining({
          kind: 'incomplete',
          progress: expect.objectContaining({
            cursor: 'retained-page',
            bytes:
              '{"products":[],"isLastPage":false,"nextToken":"retained-page"}'
                .length + 3,
          }),
        }),
        expect.any(AbortSignal)
      );
    } finally {
      vi.useRealTimers();
    }
  });
  it('leaves the same item incomplete after ten admitted GETs without making unchecked items fresh', async () => {
    const { ticket, ports, readPage, signal } = options(true);
    const reply = await runJumiaHistoryRefreshStep(scope, ports, signal);

    expect(readPage).toHaveBeenCalledTimes(10);
    expect(ports.commit).toHaveBeenCalledWith(
      ticket,
      expect.objectContaining({
        kind: 'incomplete',
        progress: expect.objectContaining({ cursor: 'page-10' }),
      }),
      expect.any(AbortSignal)
    );
    expect(reply).toEqual({
      batchId,
      refreshId,
      checked: 0,
      failed: 0,
      total: 15,
      nextCursor,
      complete: false,
    });
  });

  it('does not observe an item when its server lease is bound to another batch', async () => {
    const { ticket, ports, readPage, signal } = options(false);
    ports.claim.mockResolvedValueOnce({
      ...ticket,
      scope: { ...scope, batchId: nextCursor },
    });

    expect(await runJumiaHistoryRefreshStep(scope, ports, signal)).toBeNull();
    expect(readPage).not.toHaveBeenCalled();
  });

  it('does not release fresh evidence when the checkpoint CAS rejects a late reply', async () => {
    const { ports, readPage, signal } = options(false);
    ports.commit.mockResolvedValueOnce(null);

    expect(await runJumiaHistoryRefreshStep(scope, ports, signal)).toBeNull();
    expect(readPage).toHaveBeenCalledOnce();
  });

  it('returns fresh exact listing evidence only for the current checked item', async () => {
    const { ports, signal } = options(false);

    expect(
      await runJumiaHistoryRefreshStep(scope, ports, signal)
    ).toMatchObject({
      batchId,
      refreshId,
      checked: 1,
      failed: 0,
      total: 15,
      complete: false,
      fresh: {
        checkedAt: expect.any(String),
        itemId,
        live: true,
        listing: {
          qc: 'approved',
          clientListing: 'active',
          visibility: 'visible',
        },
      },
    });
  });
});

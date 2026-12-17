import { expect, it } from 'vitest';
import {
  type JumiaHistoryGetPermit,
  stepJumiaHistoryObservation,
} from './jumia-history-observation';
import {
  listing,
  options,
  page,
  result,
  unavailable,
} from './jumia-history-observation.test-fixtures';

function meter(permit: JumiaHistoryGetPermit | null, bytes: number) {
  return permit?.consumeDecodedBytes(bytes) ?? false;
}

it('charges failed retry bytes to the traversal and the resumed page budget', async () => {
  const first = result(page([listing()], 'cursor'));
  const failedBytes = 1_048_576 - first.bytes.byteLength - 64;
  const decisions: boolean[] = [];
  const partial = await stepJumiaHistoryObservation(
    options(async ({ admitGet }) => {
      const failed = admitGet();
      decisions.push(
        meter(failed, 400_000),
        meter(failed, failedBytes - 400_000)
      );
      for (let i = 0; i < 8; i++) decisions.push(Boolean(admitGet()));
      const success = admitGet();
      decisions.push(meter(success, first.bytes.byteLength));
      return first;
    })
  );
  expect(decisions).toEqual(Array(11).fill(true));
  expect(partial.kind).toBe('incomplete');
  if (partial.kind !== 'incomplete') throw new Error('expected checkpoint');
  expect(partial.progress.bytes).toBe(1_048_512);

  const seenBudgets: number[] = [];
  const overflow = result({ ...page(), ignored: 'x'.repeat(100) });
  expect(
    await stepJumiaHistoryObservation({
      ...options(async ({ admitGet, maxDecodedBytes }) => {
        seenBudgets.push(maxDecodedBytes);
        decisions.push(meter(admitGet(), overflow.bytes.byteLength));
        return overflow;
      }),
      resume: {
        expectedCursor: partial.progress.cursor,
        savedProgress: partial.progress,
      },
    })
  ).toMatchObject(unavailable);
  expect(seenBudgets).toEqual([64]);
  expect(decisions.at(-1)).toBe(false);
});

it.each([
  0,
  -1,
  Number.NaN,
  1.5,
  1_048_577,
])('rejects malformed or excess byte sample %s even if a valid page follows', async (sample) => {
  const terminal = result(page([listing()]));
  const decisions: boolean[] = [];
  expect(
    await stepJumiaHistoryObservation(
      options(async ({ admitGet }) => {
        const attempt = admitGet();
        decisions.push(meter(attempt, sample));
        decisions.push(meter(attempt, terminal.bytes.byteLength));
        return terminal;
      })
    )
  ).toMatchObject(unavailable);
  expect(decisions).toEqual([false, false]);
});

it.each([
  -1, 1,
])('does not let earlier retry bytes mask an inexact successful body count (%s)', async (offBy) => {
  const terminal = result(page([listing()]));
  const decisions: boolean[] = [];
  expect(
    await stepJumiaHistoryObservation(
      options(async ({ admitGet }) => {
        decisions.push(meter(admitGet(), terminal.bytes.byteLength));
        decisions.push(meter(admitGet(), terminal.bytes.byteLength + offBy));
        return terminal;
      })
    )
  ).toMatchObject(unavailable);
  expect(decisions).toEqual([true, true]);
});

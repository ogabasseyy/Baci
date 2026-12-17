import { expect, it } from 'vitest';
import { createJumiaHistoryPassStore } from './jumia-history-pass-store';
import { observationInfrastructure } from './jumia-history-pass-store.test-fixtures';
import { runJumiaHistoryRefreshStep } from './jumia-history-refresh-step';

const batchId = '10000000-0000-4000-8000-000000000001';
const refreshId = '20000000-0000-4000-8000-000000000002';

it('pins distinct membership once, rejects another actor and advances only on an acknowledged cursor', async () => {
  const fixture = observationInfrastructure();
  const actorId = 'synthetic-owner';
  const scope = {
    merchantId: fixture.members[0].authority.merchantId,
    batchId,
    refreshId,
    cursor: null,
  };
  const signal = new AbortController().signal;
  const outcome = await runJumiaHistoryRefreshStep(
    scope,
    createJumiaHistoryPassStore(fixture)({ ...scope, actorId }),
    signal
  );
  expect(outcome?.fresh?.itemId).toBe(fixture.members[0].itemId);
  const continued = { ...scope, cursor: outcome?.nextCursor ?? null };

  expect(
    await runJumiaHistoryRefreshStep(
      continued,
      createJumiaHistoryPassStore(fixture)({
        ...continued,
        actorId: 'other-actor',
      }),
      signal
    )
  ).toBeNull();
  const final = await runJumiaHistoryRefreshStep(
    continued,
    createJumiaHistoryPassStore(fixture)({ ...continued, actorId }),
    signal
  );

  expect(final).toMatchObject({
    complete: true,
    checked: 2,
    fresh: { itemId: fixture.members[1].itemId },
  });
  expect(fixture.membership).toHaveBeenCalledOnce();
  expect(fixture.consume).toHaveBeenCalledTimes(2);
  expect(
    [...fixture.rows.values()][0].outcomes.map((result) => result.kind)
  ).toEqual(['observed', 'observed']);
  expect([...fixture.rows.values()][0].outcomes[0]).not.toHaveProperty('live');
});

it('never reads from a fabricated resume or duplicate membership', async () => {
  const fixture = observationInfrastructure();
  const scope = {
    merchantId: fixture.members[0].authority.merchantId,
    batchId,
    refreshId,
    cursor: null,
  };
  const actorId = 'synthetic-owner';
  const signal = new AbortController().signal;
  fixture.membership.mockResolvedValueOnce([
    fixture.members[0],
    fixture.members[0],
  ]);
  const bind = createJumiaHistoryPassStore(fixture);
  expect(
    await runJumiaHistoryRefreshStep(scope, bind({ ...scope, actorId }), signal)
  ).toBeNull();
  const forged = { ...scope, cursor: refreshId };
  expect(
    await runJumiaHistoryRefreshStep(
      forged,
      bind({ ...forged, actorId }),
      signal
    )
  ).toBeNull();
  expect(fixture.send).not.toHaveBeenCalled();
});

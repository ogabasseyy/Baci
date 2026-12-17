import { afterEach, expect, it, vi } from 'vitest';
import { createJumiaHistoryPassStore } from './jumia-history-pass-store';
import { observationInfrastructure } from './jumia-history-pass-store.test-fixtures';
import { runJumiaHistoryRefreshStep } from './jumia-history-refresh-step';

const batchId = '10000000-0000-4000-8000-000000000001';
const refreshId = '20000000-0000-4000-8000-000000000002';

afterEach(() => vi.restoreAllMocks());

it('does not hand out a claim whose durable acknowledgement arrives after its lease expires', async () => {
  const fixture = observationInfrastructure();
  const clock = vi.spyOn(Date, 'now');
  const replace = fixture.store.replace;
  const store = {
    ...fixture.store,
    async replace(...args: Parameters<typeof replace>) {
      const saved = await replace(...args);
      if (args[2].lease) clock.mockReturnValue(args[2].lease.expiresAt);
      return saved;
    },
  };
  const scope = {
    merchantId: fixture.members[0].authority.merchantId,
    batchId,
    refreshId,
    cursor: null,
  };
  const ports = createJumiaHistoryPassStore({ ...fixture, store })({
    ...scope,
    actorId: 'synthetic-owner',
  });
  expect(await ports.claim(scope, new AbortController().signal)).toBeNull();
});

it.each([
  'credential',
  'quota',
  'wire',
] as const)('does not send a catalog GET when the %s handoff crosses a short remaining lease', async (delayAt) => {
  const fixture = observationInfrastructure();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
  const scope = {
    merchantId: fixture.members[0].authority.merchantId,
    batchId,
    refreshId,
    cursor: null,
  };
  const actorId = 'synthetic-owner';
  const signal = new AbortController().signal;
  const first = await runJumiaHistoryRefreshStep(
    scope,
    createJumiaHistoryPassStore(fixture)({ ...scope, actorId }),
    signal
  );
  expect(first?.nextCursor).toBeTruthy();
  const [[key, initial]] = [...fixture.rows.entries()];
  const expiresAt = Date.now() + 100;
  fixture.rows.set(key, { ...initial, expiresAt });
  fixture.send.mockClear();
  const continued = { ...scope, cursor: first?.nextCursor ?? null };
  const catalog = {
    ...fixture.catalog,
    readCredential: vi.fn(
      async (...args: Parameters<typeof fixture.catalog.readCredential>) => {
        const receipt = await fixture.catalog.readCredential(...args);
        if (delayAt === 'credential') clock.mockReturnValue(expiresAt);
        return receipt;
      }
    ),
    reserveQuota: vi.fn(
      async (...args: Parameters<typeof fixture.catalog.reserveQuota>) => {
        const receipt = await fixture.catalog.reserveQuota(...args);
        if (delayAt === 'quota') clock.mockReturnValue(expiresAt);
        return receipt;
      }
    ),
    sendOnce: vi.fn((...args: Parameters<typeof fixture.catalog.sendOnce>) => {
      if (delayAt === 'wire') clock.mockReturnValue(expiresAt);
      return fixture.catalog.sendOnce(...args);
    }),
  };
  const ports = createJumiaHistoryPassStore({ ...fixture, catalog })({
    ...continued,
    actorId,
  });

  expect(await runJumiaHistoryRefreshStep(continued, ports, signal)).toBeNull();
  expect(fixture.send).not.toHaveBeenCalled();
  expect(fixture.rows.get(key)?.outcomes).toEqual(initial.outcomes);
  if (delayAt === 'credential')
    expect(catalog.reserveQuota).not.toHaveBeenCalled();
  if (delayAt === 'quota') expect(catalog.sendOnce).not.toHaveBeenCalled();
  if (delayAt === 'wire') expect(catalog.sendOnce).toHaveBeenCalledOnce();
});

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
  expect(outcome?.fresh?.checkedAt).toEqual(expect.any(String));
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
  const readScope = {
    actorId,
    merchantId: scope.merchantId,
    batchId,
    refreshId,
  };
  const restarted = createJumiaHistoryPassStore(fixture);
  expect(
    await restarted.readSaved(
      readScope,
      fixture.members.map(({ itemId }) => itemId),
      signal
    )
  ).toEqual([
    {
      itemId: outcome?.fresh?.itemId,
      checkedAt: outcome?.fresh?.checkedAt,
      listing: outcome?.fresh?.listing,
    },
    {
      itemId: final?.fresh?.itemId,
      checkedAt: final?.fresh?.checkedAt,
      listing: final?.fresh?.listing,
    },
  ]);
  expect(
    await restarted.readSaved(
      { ...readScope, actorId: 'other-actor' },
      [fixture.members[0].itemId],
      signal
    )
  ).toEqual([]);
  expect(fixture.send).toHaveBeenCalledTimes(2);
});

it('withholds fresh evidence and the cursor when checkpoint acknowledgement outlives the lease', async () => {
  const fixture = observationInfrastructure();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
  const replace = fixture.store.replace;
  const store = {
    ...fixture.store,
    async replace(...args: Parameters<typeof replace>) {
      const prior = fixture.rows.get(args[0]);
      const saved = await replace(...args);
      if (!args[2].lease && prior?.lease)
        clock.mockReturnValue(prior.lease.expiresAt);
      return saved;
    },
  };
  const scope = {
    merchantId: fixture.members[0].authority.merchantId,
    batchId,
    refreshId,
    cursor: null,
  };
  const signal = new AbortController().signal;
  const actorId = 'synthetic-owner';
  const first = await runJumiaHistoryRefreshStep(
    scope,
    createJumiaHistoryPassStore(fixture)({ ...scope, actorId }),
    signal
  );
  expect(first?.nextCursor).toBeTruthy();
  const [[key, initial]] = [...fixture.rows.entries()];
  fixture.rows.set(key, { ...initial, expiresAt: Date.now() + 100 });
  const continued = { ...scope, cursor: first?.nextCursor ?? null };
  const fixtureStore = createJumiaHistoryPassStore({ ...fixture, store });
  const second = await runJumiaHistoryRefreshStep(
    continued,
    fixtureStore({ ...continued, actorId }),
    signal
  );
  expect(second).toBeNull();
  expect(fixture.send).toHaveBeenCalledTimes(2);
  const saved = await fixtureStore.readSaved(
    { actorId, merchantId: scope.merchantId, batchId, refreshId },
    [fixture.members[1].itemId],
    signal
  );
  expect(saved[0]).toMatchObject({
    itemId: fixture.members[1].itemId,
    checkedAt: expect.any(String),
  });
  expect(saved[0]).not.toHaveProperty('live');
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

import { describe, expect, it } from 'vitest';
import {
  type JumiaCreateSettlementPorts,
  reconcileJumiaCreateStep,
} from './jumia-create-settlement';
import {
  catalog,
  feed,
  fixture,
  id,
  work,
} from './jumia-create-settlement.test-fixtures';

describe('protected creation checkpoint fencing', () => {
  it('cannot advance a stale generation or use an ambiguous quota reservation', async () => {
    const original = work();
    const f = fixture(original, [feed(['FAILED', 'FAILED'])]);
    const stale: JumiaCreateSettlementPorts = {
      ...f.ports,
      load: async () => ({ ...original, generation: '99' }),
    };
    expect(
      await reconcileJumiaCreateStep(stale, new AbortController().signal)
    ).toBe('held');
    f.loseReserveAck = true;
    expect(await f.step()).toBe('held');
    expect(f.gets()).toHaveLength(0);
    expect(f.checkpoint()).toMatchObject({ spent: 1 });
    f.loseReserveAck = false;
    expect(await f.step()).toBe('finished');
    expect(f.gets()).toHaveLength(1);
  });

  it('does not consume or save on a stale echoed reservation or quota denial', async () => {
    const f = fixture(work(), [feed(['FAILED', 'FAILED'])]);
    const ports: JumiaCreateSettlementPorts = {
      ...f.ports,
      async reserveRead(...args) {
        const reservation = await f.ports.reserveRead(...args);
        if (!reservation) return null;
        return {
          ...reservation,
          frame: {
            ...reservation.frame,
            work: { ...reservation.frame.work, generation: '10' },
          },
        };
      },
    };
    expect(
      await reconcileJumiaCreateStep(ports, new AbortController().signal)
    ).toBe('held');
    expect(f.events).toEqual(['reserve']);
    f.denyQuota = true;
    expect(await f.step()).toBe('held');
    expect(f.events).toEqual(['reserve', 'reserve']);
    expect(f.gets()).toHaveLength(0);
  });

  it('does not retry a committed checkpoint after its acknowledgment is lost', async () => {
    const f = fixture(work(), [feed(['FAILED', 'FAILED'])]);
    f.loseSaveAck = true;
    expect(await f.step()).toBe('held');
    expect(await f.step()).toBe('finished');
    expect(f.events).toEqual(['reserve', 'consume', 'GET', 'save']);
  });

  it('cannot save an observation overtaken by a newer generation', async () => {
    const f = fixture(work(), [feed(['FAILED', 'FAILED'])]);
    const ports: JumiaCreateSettlementPorts = {
      ...f.ports,
      async readOnce(...args) {
        const reading = await f.ports.readOnce(...args);
        f.setGeneration('2');
        return reading;
      },
    };
    expect(
      await reconcileJumiaCreateStep(ports, new AbortController().signal)
    ).toBe('held');
    expect(f.gets()).toHaveLength(1);
    expect(f.checkpoint()).toMatchObject({
      stage: 'feed',
      revision: 1,
      spent: 1,
    });
  });

  it('does not advance stale work when two steps load the same exact revision', async () => {
    const f = fixture(work(), [feed(['FAILED', 'FAILED'])]);
    const results = await Promise.all([f.step(), f.step()]);
    expect(results.sort()).toEqual(['finished', 'held']);
    expect(f.gets()).toHaveLength(1);
    expect(f.events.filter((event) => event === 'save')).toHaveLength(1);
  });

  it('cannot credit a candidate from page one while the scan still has a next page at the read limit', async () => {
    const f = fixture(work(), [
      feed(['COMPLETED', 'FAILED']),
      catalog({ match: true, token: 't1' }),
      ...Array.from({ length: 7 }, (_, index) =>
        catalog({ token: `t${index + 2}` })
      ),
    ]);
    for (let step = 0; step < 8; step++)
      expect(await f.step()).toBe('progressed');
    expect(await f.step()).toBe('finished');
    expect(f.checkpoint()).toMatchObject({
      rows: [
        { kind: 'unresolved', reason: 'catalog-incomplete' },
        { kind: 'rejected' },
      ],
    });
  });

  it('bounds repeated ambiguous reservations, even if no read was dispatched', async () => {
    const f = fixture(work(), []);
    f.loseReserveAck = true;
    expect(await f.step()).toBe('held');
    expect(await f.step()).toBe('held');
    expect(await f.step()).toBe('held');
    expect(await f.step()).toBe('finished');
    expect(f.events).toEqual(['reserve', 'reserve', 'reserve', 'save']);
    expect(f.checkpoint()).toMatchObject({
      rows: [{ kind: 'unresolved' }, { kind: 'unresolved' }],
    });
  });

  it('holds without reading if the original attempt has no durable feed receipt', async () => {
    const f = fixture({ ...work(), feedId: null }, []);
    expect(await f.step()).toBe('held');
    expect(f.events).toEqual([]);
  });

  it.each([
    {
      failure: 'malformed response',
      exhausted: false,
      reason: 'catalog-invalid',
    },
    {
      failure: 'no-read budget exhaustion',
      exhausted: true,
      reason: 'read-budget',
    },
  ])('finalizes the previously saved match when the last sibling has $failure', async ({
    exhausted,
    reason,
  }) => {
    const f = fixture(work(), [
      feed(['COMPLETED', 'COMPLETED']),
      catalog({ match: true }),
      ...(exhausted ? [] : [catalog({ malformed: true })]),
    ]);
    expect(await f.step()).toBe('progressed');
    expect(await f.step()).toBe('progressed');
    expect(f.checkpoint()).toMatchObject({
      rows: [
        { kind: 'matched', productId: id(9), variationId: id(10) },
        { kind: 'pending' },
      ],
    });
    if (exhausted) {
      f.loseReserveAck = true;
      for (let step = 0; step < 8; step++) expect(await f.step()).toBe('held');
    }
    expect(await f.step()).toBe('finished');
    expect(f.checkpoint()).toMatchObject({
      rows: [
        { kind: 'created', productId: id(9), variationId: id(10) },
        { kind: 'unresolved', reason },
      ],
    });
    expect(f.gets()).toHaveLength(exhausted ? 2 : 3);
  });

  it('rejects a no-evidence attempt to promote a pending sibling', async () => {
    const original = work();
    const f = fixture(original, [feed(['COMPLETED', 'FAILED'])]);
    expect(await f.step()).toBe('progressed');
    const expected = { ...original, checkpoint: f.checkpoint() };
    const [first, second] = original.items;
    expect(
      await f.ports.save(
        expected,
        {
          stage: 'finished',
          revision: expected.checkpoint.revision + 1,
          rows: [
            {
              kind: 'created',
              itemId: first.itemId,
              sellerSku: first.sellerSku,
              productId: id(9),
              variationId: id(10),
            },
            {
              kind: 'rejected',
              itemId: second.itemId,
              sellerSku: second.sellerSku,
            },
          ],
        },
        new AbortController().signal
      )
    ).toBeNull();
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkpoint,
  closeOrderFixtures,
  fixtureSocket,
} from './web-order-recovery-nomination.pg.test-helpers';
import {
  createRolloverFixture,
  successorCheckpoint,
} from './web-order-recovery-rollover.pg.test-helpers';

vi.mock('@/env', () => ({}));

afterEach(closeOrderFixtures);

describe.skipIf(!fixtureSocket)('dormant OAuth order rollover on PG17', () => {
  it('resamples the delivered overlap but imports and notifies only the fresh order', async () => {
    const fixture = await createRolloverFixture();
    const { first, original, legacy } = await fixture.completeFirst();
    const successor = await fixture.openSuccessor();
    const { priorOrder, newOrder } = fixture;
    expect(successor).toMatchObject({
      priorCursor: checkpoint,
      updatedAfter: first.updatedAfter,
      checkpoint: successorCheckpoint,
    });
    expect(successor.leaseId).not.toBe(first.leaseId);
    expect(successor.windowId).not.toBe(first.windowId);

    expect(await fixture.run(successor, [priorOrder, newOrder])).toBe(true);
    expect(fixture.reads).toEqual([
      'orders',
      priorOrder.id,
      'orders',
      priorOrder.id,
      newOrder.id,
    ]);
    expect(await fixture.countMeteredReads()).toBe(5);
    expect(fixture.sends).toEqual([priorOrder.id, newOrder.id]);
    expect(await fixture.legacyStamp()).toEqual(legacy);

    expect(await fixture.physicalEffect(first, priorOrder.id)).toEqual(
      original
    );
    expect(
      await fixture.physicalEffect(successor, priorOrder.id)
    ).toBeUndefined();
    const fresh = await fixture.physicalEffect(successor, newOrder.id);
    expect(fresh).toMatchObject({ countryCode: 'KE', delivered: true });
    expect(fresh?.canonicalId).not.toBe(original.canonicalId);
    expect(fresh?.cacheId).not.toBe(original.cacheId);
    expect(fresh?.attemptId).not.toBe(original.attemptId);

    expect(await fixture.carry(successor)).toMatchObject([
      {
        orderId: priorOrder.id,
        countryCode: 'NG',
        originWindowId: first.windowId,
        originLeaseId: first.leaseId,
        canonicalId: original.canonicalId,
        cacheId: original.cacheId,
        attemptId: original.attemptId,
        digestMatchesOrigin: true,
      },
    ]);
    expect(await fixture.stored()).toMatchObject({
      completed: successorCheckpoint,
      completedLease: successor.leaseId,
      generations: 2,
      windowState: 'finished',
      imports: 1,
      caches: 2,
      items: 2,
      attempts: 0,
      delivered: 0,
      oauthAttempts: 2,
      oauthDelivered: 2,
    });
    expect(await fixture.terminal(first)).toEqual({ base: true, carry: false });
    expect(await fixture.terminal(successor)).toEqual({
      base: true,
      carry: true,
    });
  });

  it('holds a changed fresh item sample without reimporting, resending, or advancing', async () => {
    const fixture = await createRolloverFixture();
    const { first, original, legacy } = await fixture.completeFirst();
    const successor = await fixture.openSuccessor();
    const { priorOrder, newOrder } = fixture;

    expect(
      await fixture.run(successor, [priorOrder, newOrder], { changeItem: true })
    ).toBe(false);
    expect(fixture.reads).toEqual([
      'orders',
      priorOrder.id,
      'orders',
      priorOrder.id,
    ]);
    expect(await fixture.countMeteredReads()).toBe(4);
    expect(fixture.sends).toEqual([priorOrder.id]);
    expect(await fixture.legacyStamp()).toEqual(legacy);
    expect(await fixture.physicalEffect(first, priorOrder.id)).toEqual(
      original
    );
    expect(
      await fixture.physicalEffect(successor, priorOrder.id)
    ).toBeUndefined();
    expect(
      await fixture.physicalEffect(successor, newOrder.id)
    ).toBeUndefined();
    expect(await fixture.carry(successor)).toEqual([]);
    expect(await fixture.terminal(successor)).toEqual({
      base: false,
      carry: false,
    });
    expect(await fixture.stored()).toMatchObject({
      completed: checkpoint,
      completedLease: first.leaseId,
      generations: 2,
      imports: 0,
      caches: 1,
      items: 1,
      attempts: 0,
      delivered: 0,
      oauthAttempts: 1,
      oauthDelivered: 1,
      manifests: [
        { orderId: newOrder.id, country: 'KE' },
        { orderId: priorOrder.id, country: 'NG' },
      ],
    });
  });

  it('holds after discarded carry COMMIT ACK; a retained selection still resamples and sends only the fresh order', async () => {
    const fixture = await createRolloverFixture();
    const { first, original, legacy } = await fixture.completeFirst();
    const successor = await fixture.openSuccessor();
    const { priorOrder, newOrder } = fixture;
    const listing = [priorOrder, newOrder];

    expect(await fixture.run(successor, listing, { loseCarry: true })).toBe(
      false
    );
    expect(fixture.lostCarry).toEqual([successor.leaseId]);
    expect(fixture.sends).toEqual([priorOrder.id]);
    expect(fixture.reads).toEqual([
      'orders',
      priorOrder.id,
      'orders',
      priorOrder.id,
    ]);
    expect(await fixture.countMeteredReads()).toBe(4);
    const carry = await fixture.carry(successor);
    expect(carry).toMatchObject([
      {
        orderId: priorOrder.id,
        originLeaseId: first.leaseId,
        digestMatchesOrigin: true,
      },
    ]);
    expect(await fixture.stored()).toMatchObject({
      completed: checkpoint,
      completedLease: first.leaseId,
      generations: 2,
      imports: 0,
      oauthAttempts: 1,
    });
    expect(await fixture.terminal(successor)).toEqual({
      base: false,
      carry: false,
    });

    const retained = await fixture.readRetained();
    expect(retained).toEqual(successor);
    expect(await fixture.run(retained, listing, { retained: true })).toBe(true);
    expect(fixture.reads.slice(4)).toEqual([
      'orders',
      priorOrder.id,
      newOrder.id,
    ]);
    expect(await fixture.countMeteredReads()).toBe(7);
    expect(fixture.sends).toEqual([priorOrder.id, newOrder.id]);
    expect(await fixture.carry(successor)).toEqual(carry);
    expect(await fixture.physicalEffect(first, priorOrder.id)).toEqual(
      original
    );
    expect(await fixture.legacyStamp()).toBe(legacy);
    expect(await fixture.stored()).toMatchObject({
      completed: successorCheckpoint,
      completedLease: successor.leaseId,
      generations: 2,
      imports: 1,
      oauthAttempts: 2,
      oauthDelivered: 2,
    });
    expect(await fixture.terminal(successor)).toEqual({
      base: true,
      carry: true,
    });
  }, 15000);
});

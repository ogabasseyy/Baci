import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  closeRecoveryFixture,
  modes,
  recoveryFixture,
  socket,
} from './web-stock-recovery-nomination.pg.test-helpers';

vi.mock('@/env', () => ({}));
vi.mock('./jumia-quota-client', () => ({ reserveJumiaRequestSlot: vi.fn() }));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));

type Fixture = Awaited<ReturnType<typeof recoveryFixture>>;

async function expectSlots(
  f: Fixture,
  before: string[],
  added: (string | null)[] = [],
  retained: (string | null)[] = []
) {
  const actual = await f.slots();
  // Earlier cases' unrelated charges may age out of the shared SQL bucket.
  expect(actual.filter((id) => !before.includes(id))).toEqual(
    [...added].sort()
  );
  expect(actual).toEqual(expect.arrayContaining(retained));
}

async function expectAttempt(
  f: Fixture,
  before: string[],
  state: 'unknown' | 'accepted'
) {
  const batch = await f.stored();
  expect(batch).toMatchObject({
    state,
    feed_id: state === 'accepted' ? f.feedId : null,
    attempt_id: expect.any(String),
    dispatch_attempt: batch.attempt_id,
    quota_jti: expect.any(String),
    original_lease: f.candidate.lease,
    proof_id: f.candidate.issued.proofId,
    authority_id: f.candidate.authority,
    wire_sha256: f.wireSha256,
    mapping_id: f.selected.mappingId,
    seller_sku: f.selected.sellerSku,
    product_id: f.candidate.outboundSid,
    stock: 5,
    outcome: null,
    settled_lease: null,
    reconciliations: 0,
  });
  await expectSlots(f, before, [batch.quota_jti]);
  return batch;
}

async function expectSettled(
  f: Fixture,
  accepted: Awaited<ReturnType<Fixture['stored']>>,
  afterPost: string[]
) {
  const settled = await f.stored();
  expect(settled).toMatchObject({
    state: 'accepted',
    attempt_id: accepted.attempt_id,
    dispatch_attempt: accepted.attempt_id,
    feed_id: f.feedId,
    settled_attempt: accepted.attempt_id,
    settled_feed: f.feedId,
    original_lease: f.candidate.lease,
    proof_id: f.candidate.issued.proofId,
    quota_jti: accepted.quota_jti,
    authority_id: f.candidate.authority,
    wire_sha256: f.wireSha256,
    mapping_id: f.selected.mappingId,
    seller_sku: f.selected.sellerSku,
    product_id: f.candidate.outboundSid,
    stock: 5,
    outcome: 'applied',
    settled_lease: expect.any(String),
    fresh_id: expect.any(String),
    fresh_scope: f.selected.scope,
    fresh_after_acceptance: true,
    reconciliations: 1,
  });
  expect(settled.settled_lease).not.toBe(settled.original_lease);
  expect(settled.fresh_id).not.toBe(f.observation.leaseId);
  expect(f.readSlots).toHaveLength(2);
  await expectSlots(f, afterPost, f.readSlots, [accepted.quota_jti]);
  expect(f.effects).toEqual(['POST stock', 'GET shops', 'GET feed']);
  return settled;
}

describe.skipIf(!socket)(
  'stock recovery nomination through native PG17',
  () => {
    afterEach(closeRecoveryFixture);

    it.each(
      modes
    )('reuses only the exact retained NEW proof in %s', async (mode) => {
      const f = await recoveryFixture(mode);
      const before = await f.slots();
      const original = await f.stored();
      const scope = f.selected.scope;
      const crossed =
        scope.connectionType === 'oauth'
          ? { ...scope, familyId: randomUUID() }
          : { ...scope, authorizationId: randomUUID() };
      for (const selection of [
        { ...f.selected, scope: crossed },
        { ...f.selected, mappingId: randomUUID() },
        { ...f.selected, sellerSku: f.selected.sellerSku.trim() },
        {
          ...f.selected,
          marketplace: { marketplaceKey: 'jumia-gh', countryCode: 'GH' },
        },
      ]) {
        expect(await f.tick(selection)).toBe('held');
      }
      expect(await f.stored()).toEqual(original);
      await expectSlots(f, before);
      expect(f.effects).toEqual([]);

      expect(await f.tick()).toBe('accepted');
      await expectAttempt(f, before, 'accepted');
      expect(f.effects).toEqual(['POST stock']);
    });

    it.each(
      modes
    )('never reissues or posts after losing the admission ACK in %s', async (mode) => {
      const f = await recoveryFixture(mode);
      const before = await f.slots();
      expect(await f.tick(f.selected, 'admission')).toBe('held');
      const unknown = await expectAttempt(f, before, 'unknown');
      const committed = await f.slots();
      expect(await f.tick()).toBe('held');
      expect(await f.tick()).toBe('held');
      expect(await f.stored()).toEqual(unknown);
      await expectSlots(f, committed, [], [unknown.quota_jti]);
      expect(f.effects).toEqual([]);
    });

    it.each(
      modes
    )('recovers a lost acceptance ACK after original seals are purged in %s', async (mode) => {
      const f = await recoveryFixture(mode);
      const before = await f.slots();
      expect(await f.tick(f.selected, 'acceptance')).toBe('held');
      const accepted = await expectAttempt(f, before, 'accepted');
      expect(f.effects).toEqual(['POST stock']);

      // The accepted and still-new targets have separately issued proofs and
      // distinct scopes. The normal observation guard permits real deletion only
      // after the native deadline. No timestamps or immutable rows are rewritten.
      const stale = await f.nextSeed();
      const staleBefore = await f.stored(stale.issued.batchId);
      const postSlots = await f.slots();
      const origins = [f.observation.leaseId, stale.observation.leaseId];
      await f.purgeSeals(origins);
      expect(await f.tick(stale.selected)).toBe('held');
      expect(
        await f.tick({ ...f.selected, sellerSku: f.selected.sellerSku.trim() })
      ).toBe('held');
      expect(await f.tick({ ...f.selected, scope: stale.selected.scope })).toBe(
        'held'
      );
      expect(await f.stored(stale.issued.batchId)).toEqual(staleBefore);
      expect(await f.stored()).toEqual(accepted);
      await expectSlots(f, postSlots, [], [accepted.quota_jti]);
      expect(f.effects).toEqual(['POST stock']);

      expect(await f.tick()).toBe('settled');
      const settled = await expectSettled(f, accepted, postSlots);
      const afterSettle = await f.slots();
      expect(await f.tick()).toBe('held');
      expect(await f.stored()).toEqual(settled);
      await expectSlots(
        f,
        afterSettle,
        [],
        [settled.quota_jti, ...f.readSlots]
      );
      expect(f.effects).toEqual(['POST stock', 'GET shops', 'GET feed']);
    }, 21_000);

    it.each(
      modes
    )('does not re-observe or redispatch after a lost settlement ACK in %s', async (mode) => {
      const f = await recoveryFixture(mode);
      const before = await f.slots();
      expect(await f.tick()).toBe('accepted');
      const accepted = await expectAttempt(f, before, 'accepted');
      const afterPost = await f.slots();
      expect(await f.tick(f.selected, 'settlement')).toBe('held');
      const settled = await expectSettled(f, accepted, afterPost);
      const afterSettle = await f.slots();
      expect(await f.tick()).toBe('held');
      expect(await f.stored()).toEqual(settled);
      await expectSlots(
        f,
        afterSettle,
        [],
        [settled.quota_jti, ...f.readSlots]
      );
      expect(f.effects).toEqual(['POST stock', 'GET shops', 'GET feed']);
    });

    it.each(
      modes
    )('never admits retained NEW when the nomination is revoked in %s', async (mode) => {
      const f = await recoveryFixture(mode);
      const original = await f.stored();
      const before = await f.slots();
      expect(await f.tick(f.selected, undefined, 'before-effects')).toBe(
        'held'
      );
      expect(await f.stored()).toEqual(original);
      await expectSlots(f, before);
      expect(f.effects).toEqual([]);
    });

    it.each(
      modes
    )('never reads the feed when the nomination is revoked after observation in %s', async (mode) => {
      const f = await recoveryFixture(mode);
      const before = await f.slots();
      expect(await f.tick()).toBe('accepted');
      const accepted = await expectAttempt(f, before, 'accepted');
      const afterPost = await f.slots();
      expect(await f.tick(f.selected, undefined, 'after-observation')).toBe(
        'held'
      );
      expect(await f.stored()).toEqual({ ...accepted, later_seals: 1 });
      expect(f.effects).toEqual(['POST stock', 'GET shops']);
      expect(f.readSlots).toHaveLength(1);
      await expectSlots(f, afterPost, f.readSlots, [accepted.quota_jti]);
    });

    it.each(
      modes
    )('holds an issued target without any applied baseline in %s', async (mode) => {
      const f = await recoveryFixture(mode, false);
      const before = await f.slots();
      const original = await f.stored();
      expect(original).toMatchObject({
        state: 'new',
        attempt_id: null,
        stock: null,
      });
      expect(await f.tick()).toBe('held');
      expect(await f.tick()).toBe('held');
      expect(await f.stored()).toEqual(original);
      await expectSlots(f, before);
      expect(f.effects).toEqual([]);
    });
  }
);

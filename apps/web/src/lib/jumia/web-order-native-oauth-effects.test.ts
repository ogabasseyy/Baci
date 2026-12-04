import { expect, it, vi } from 'vitest';
import {
  attestSql,
  canonical,
  finishSql,
  id,
  importSql,
  input,
  native,
  prefix,
} from './web-order-native-oauth-effects.test-helpers';

vi.mock('@/env', () => ({}));

it('returns only committed exact attestation after native COMMIT and literal release', async () => {
  const sample = input();
  const f = native(sample.ready);
  const commit = f.hold('COMMIT');
  const pending = f.effects.attest(sample.window, f.signal);
  const observed = pending.then(() => 'returned');
  expect(
    await Promise.race([commit.entered.then(() => 'committing'), observed])
  ).toBe('committing');
  expect(f.query.mock.calls).toHaveLength(5);
  expect(f.query.mock.calls.slice(0, 3)).toEqual(prefix);
  const [sql, values] = f.query.mock.calls[3] ?? [];
  expect(sql).toBe(attestSql);
  expect(values).toHaveLength(1);
  expect(JSON.parse(String(values?.[0]))).toEqual(sample.window);
  expect(f.query.mock.calls[4]).toEqual(['COMMIT']);
  expect(f.dispose).not.toHaveBeenCalled();
  f.setStatus('I');
  commit.reply({ command: 'COMMIT', rows: [] });
  expect(await pending).toEqual({ status: 'committed', value: sample.ready });
  expect(f.dispose.mock.calls).toEqual([['reuse']]);
  expect(Object.keys(f.effects).sort()).toEqual([
    'attest',
    'finish',
    'importOrder',
    'readBackVerifiedManifest',
    'readRetainedSelection',
    'recordCarriedCompletion',
  ]);
});

it.each([
  'GH',
  'NG',
])('imports exact decoded %s item country and identity in provider order', async (country) => {
  const sample = input(country);
  const f = native(canonical);
  expect(await f.effects.importOrder(sample.import, f.signal)).toEqual({
    status: 'committed',
    value: canonical,
  });
  expect(f.query).toHaveBeenCalledTimes(5);
  expect(f.query.mock.calls.slice(0, 3)).toEqual(prefix);
  expect(f.query.mock.calls[4]).toEqual(['COMMIT']);
  const [sql, values] = f.query.mock.calls[3] ?? [];
  expect(sql).toBe(importSql);
  expect(values?.slice(0, 3)).toEqual([
    id(3),
    'jumia-order-1',
    sample.import.member.listingFingerprint,
  ]);
  const decode = (index: number): unknown =>
    JSON.parse(String(values?.[index]));
  expect(decode(3)).toMatchObject({
    order_number: 'JUMIA-12345',
    expected_item_count: 2,
    total: 250_000,
  });
  expect(decode(4)).toMatchObject([
    { line_id: 1, fulfillment_data: { jumia_order_item_id: 'item-2' } },
    { line_id: 2, fulfillment_data: { jumia_order_item_id: 'item-1' } },
  ]);
  expect(decode(5)).toMatchObject({
    items: [{ id: 'item-2' }, { id: 'item-1' }],
  });
  expect(decode(6)).toEqual({
    shopId: id(4),
    countryCode: country,
    itemAuthorities: [
      { orderItemId: 'item-2', shopId: id(4), countryCode: country },
      { orderItemId: 'item-1', shopId: id(4), countryCode: country },
    ],
  });
  expect(f.dispose.mock.calls).toEqual([['reuse']]);
});

it.each([
  true,
  false,
  null,
])('reports only the committed finish scalar %j', async (value) => {
  const sample = input();
  const f = native(value);
  expect(await f.effects.finish(sample.finish, f.signal)).toEqual({
    status: 'committed',
    value,
  });
  expect(f.query.mock.calls).toEqual([
    ...prefix,
    [finishSql, [id(3), sample.finish.updatedBefore]],
    ['COMMIT'],
  ]);
  expect(f.dispose.mock.calls).toEqual([['reuse']]);
});

it('commits known SQL NULL and an exact independently bounded hold without treating them as readiness', async () => {
  const sample = input();
  const f = native(null);
  expect(await f.effects.attest(sample.window, f.signal)).toEqual({
    status: 'committed',
    value: null,
  });
  const reason = { status: 'held', reason: 'member_item_limit' };
  const h = native(reason);
  const overflow = {
    ...sample.window,
    members: [{ ...sample.import.member, totalItems: 129 }],
  };
  expect(await h.effects.attest(overflow, h.signal)).toEqual({
    status: 'committed',
    value: reason,
  });
  const i = native(null);
  expect(await i.effects.importOrder(sample.import, i.signal)).toEqual({
    status: 'committed',
    value: null,
  });
});

it.each([
  { jumiaOrderId: 'other-order' },
  { canonicalId: 'ffffffff-ffff-ffff-ffff-ffffffffffff' },
  { canonicalId: id(6).toUpperCase() },
  { extra: 'synthetic-private-data' },
])('discards a non-exact canonical import receipt: %j', async (change) => {
  const f = native({ ...canonical, ...change });
  expect(await f.effects.importOrder(input().import, f.signal)).toBeNull();
  expect(f.query.mock.calls).toHaveLength(4);
  expect(f.dispose.mock.calls).toEqual([['discard']]);
});

it.each([
  'scope',
  'country',
  'lease',
  'unknown member status',
  'hold',
] as const)('does not commit an untrusted attestation response (%s)', async (mismatch) => {
  const sample = input();
  const reply = {
    scope: {
      ...sample.ready,
      scope: { ...sample.window.scope, merchantId: id(8) },
    },
    country: {
      ...sample.ready,
      members: [
        { ...sample.import.member, status: 'pending', countryCode: 'GH' },
      ],
    },
    lease: { ...sample.ready, leaseId: id(8) },
    'unknown member status': {
      ...sample.ready,
      members: [{ ...sample.import.member, status: 'carried' }],
    },
    hold: { status: 'held', reason: 'manifest_limit' },
  }[mismatch];
  const f = native(reply);
  expect(await f.effects.attest(sample.window, f.signal)).toBeNull();
  expect(f.query.mock.calls).toHaveLength(4);
  expect(f.dispose.mock.calls).toEqual([['discard']]);
});

it('holds unverified scope, crossed item country, fake parent echo and generic input without acquiring', async () => {
  const sample = input();
  const f = native(null);
  const { oauthAuthority: _, ...noAuthority } = sample.window.scope;
  expect(
    await f.effects.attest({ ...sample.window, scope: noAuthority }, f.signal)
  ).toBeNull();
  expect(
    await f.effects.attest(
      { ...sample.window, credentialVersion: '9' },
      f.signal
    )
  ).toBeNull();
  const extra = { ...sample.window, operation: 'arbitrary' };
  expect(await f.effects.attest(extra, f.signal)).toBeNull();
  const crossed = input();
  const first = crossed.import.itemsSample.items[0];
  first.country = { ...first.country, code: 'GH' };
  expect(await f.effects.importOrder(crossed.import, f.signal)).toBeNull();
  const noParent = {
    ...sample.import,
    itemsSample: { items: sample.import.itemsSample.items },
  };
  expect(await f.effects.importOrder(noParent, f.signal)).toBeNull();
  expect(f.acquire).not.toHaveBeenCalled();
});

it.each([
  'infinity',
  '2026-04-25T08:10:00.000Z',
  '2026-04-25T08:10:00+00:00',
  '2026-02-31T08:10:00Z',
  '2026-04-25T08:10:60Z',
])('holds noncanonical finish timestamp %s before any session acquisition', async (updatedBefore) => {
  const f = native(true);
  expect(
    await f.effects.finish({ leaseId: id(3), updatedBefore }, f.signal)
  ).toBeNull();
  expect(f.acquire).not.toHaveBeenCalled();
});

it('holds a completed-member sampling frame before native import', async () => {
  const sample = input();
  const f = native(canonical);
  const completed = {
    ...sample.import,
    member: { ...sample.import.member, status: 'completed' as const },
  };
  expect(await f.effects.importOrder(completed, f.signal)).toBeNull();
  expect(f.acquire).not.toHaveBeenCalled();
});

it('rejects too many order members and non-data properties before acquiring', async () => {
  const sample = input();
  const f = native(null);
  const list = Array.from({ length: 1_002 }, (_, index) => ({
    ...sample.import.member,
    orderId: `synthetic-${index}`,
  }));
  expect(
    await f.effects.attest({ ...sample.window, members: list }, f.signal)
  ).toBeNull();
  const read = vi.fn(() => sample.window.leaseId);
  const accessor = Object.defineProperty({ ...sample.window }, 'leaseId', {
    get: read,
  });
  expect(await f.effects.attest(accessor, f.signal)).toBeNull();
  expect(read).not.toHaveBeenCalled();
  expect(f.acquire).not.toHaveBeenCalled();
});

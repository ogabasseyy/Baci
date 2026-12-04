import { expect, it } from 'vitest';
import {
  carrySql,
  input,
  native,
  prefix,
} from './web-order-native-oauth-effects.test-helpers';

function sample() {
  const order = input();
  return {
    ...order.import,
    member: { ...order.import.member, status: 'completed' as const },
  };
}

it('reports a carried completion only after its exact command commits idle', async () => {
  const source = sample();
  const f = native(true);
  const commit = f.hold('COMMIT');
  const pending = f.effects.recordCarriedCompletion(source, f.signal);
  let exposed = false;
  void pending.then(() => {
    exposed = true;
  });
  await commit.entered;
  expect(exposed).toBe(false);
  expect(f.query.mock.calls.slice(0, 3)).toEqual(prefix);
  const [sql, args] = f.query.mock.calls[3] ?? [];
  expect(sql).toBe(carrySql);
  expect(args?.slice(0, 3)).toEqual([
    source.leaseId,
    'jumia-order-1',
    source.member.listingFingerprint,
  ]);
  expect(args).toHaveLength(7);
  expect(
    JSON.parse(String(args?.[4])).map(
      ({
        fulfillment_data,
      }: {
        fulfillment_data: { jumia_order_item_id: string };
      }) => fulfillment_data.jumia_order_item_id
    )
  ).toEqual(['item-2', 'item-1']);
  expect(JSON.parse(String(args?.[6]))).toMatchObject({
    countryCode: source.member.countryCode,
    shopId: source.scope.shopId,
  });
  expect(f.query.mock.calls.at(-1)).toEqual(['COMMIT']);
  f.setStatus('I');
  commit.reply({ command: 'COMMIT', rows: [] });
  expect(await pending).toEqual({ status: 'committed', value: true });
  expect(f.dispose.mock.calls).toEqual([['reuse']]);
});

it.each([
  'pending',
  'missing',
  'changed fingerprint',
  'changed item shop',
] as const)('holds a %s sampling frame before acquiring a carry session', async (kind) => {
  const exact = sample();
  const original = input().import;
  const altered = {
    pending: { ...exact, member: { ...exact.member, status: 'pending' } },
    missing: original,
    'changed fingerprint': {
      ...exact,
      member: {
        ...exact.member,
        listingFingerprint: `v1:sha256:${'a'.repeat(64)}`,
      },
    },
    'changed item shop': {
      ...exact,
      itemsSample: {
        ...exact.itemsSample,
        items: exact.itemsSample.items.map((item) => ({
          ...item,
          shopId: 'f0000000-0000-4000-8000-000000000010',
        })),
      },
    },
  }[kind];
  const f = native(true);
  expect(
    await Reflect.apply(f.effects.recordCarriedCompletion, undefined, [
      altered,
      f.signal,
    ])
  ).toBeNull();
  expect(f.acquire).not.toHaveBeenCalled();
});

it('discards a truthy but non-boolean proof before committing', async () => {
  const f = native({ carried: true });
  expect(
    await f.effects.recordCarriedCompletion(sample(), f.signal)
  ).toBeNull();
  expect(f.query.mock.calls).toHaveLength(4);
  expect(f.dispose.mock.calls).toEqual([['discard']]);
});

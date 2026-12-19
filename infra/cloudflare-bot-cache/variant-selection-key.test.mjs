import assert from 'node:assert/strict';
import test from 'node:test';
import { selectionKey } from './variant-selection-key.mjs';

const id = '0045a8d6-db48-4b9e-b3b9-e0c230a0602a';
const exact = `?variantId=${id}`;
const feed = `${exact}&condition=used&color=Rose+Gold`;
const keyFor = (query) =>
  selectionKey(new URL(query, 'https://ogabassey.com/phones/pixel'));

test('keeps the original key for a bare SKU and isolates each exact feed query', () => {
  assert.deepEqual(keyFor(exact), { id, key: id });
  for (const query of [feed, `${feed}&storage=512GB`]) {
    assert.deepEqual(keyFor(query), {
      id,
      key: `feed-${encodeURIComponent(query)}`,
    });
  }
});

test('rejects incomplete, repeated, noncanonical and non-feed selections', () => {
  for (const query of [
    '?variantId=bad',
    `${exact}&color=Rose+Gold&condition=used`,
    `${exact}&condition=used&storage=512GB&color=Blue`,
    `${feed}&storage=+512GB`,
    `${exact}&condition=used`,
    `${exact}&color=Blue`,
    feed.replace('used', 'unknown'),
    feed.replace('+', '%20'),
    feed.replace('Rose+Gold', '+'),
    `${feed}&color=Blue`,
    `${feed}&variantId=${id}`,
    `${feed}&condition=used`,
    `${feed}&offer_id=offer`,
    `${feed}&utm_source=ad`,
    `${feed}&__baci_metadata_cache_bucket=streaming`,
  ])
    assert.equal(keyFor(query), null, query);
});

test('bounds individual values, parameter count and total query length', () => {
  const storage = `${feed}&storage=`;
  assert.ok(keyFor(storage + 'a'.repeat(128)));
  assert.equal(keyFor(storage + 'a'.repeat(129)), null);
  const axes = [
    'storage',
    'ram',
    'processor',
    'gpu',
    'pn',
    'os',
    'model',
    'display',
    'size',
    'platform',
    'sim_type',
  ];
  axes.sort();
  const full = feed + axes.map((axis) => `&${axis}=x`).join('');
  assert.ok(keyFor(full));
  assert.equal(keyFor(`${full}&warranty=x`), null);
  assert.equal(
    keyFor(feed + axes.map((axis) => `&${axis}=${'x'.repeat(70)}`).join('')),
    null
  );
});

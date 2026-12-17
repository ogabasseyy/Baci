import { expect, it } from 'vitest';
import { id } from './jumia-create-settlement.test-fixtures';
import {
  isWitnessedCreateMatch,
  mergeCreateCatalogWitnesses,
} from './jumia-create-settlement-witnesses';

const facts = Array.from({ length: 1024 }, (_, index) => ({
  productId: id(9),
  variationId: id(100 + index),
  sellerSkuSha256: index.toString(16).padStart(64, '0'),
}));

it('retains a stable bounded census at capacity when a later sibling repeats an identity', () => {
  expect(mergeCreateCatalogWitnesses(facts, [facts[7]])).toEqual(facts);
});

it('fails closed when a fresh observation would exceed capacity', () => {
  expect(
    mergeCreateCatalogWitnesses(facts, [{ ...facts[7], productId: id(10000) }])
  ).toBeNull();
});

it('does not approve a match if an earlier scan witnessed the same variation in another product', () => {
  const match = facts[7];
  const prior = { ...match, productId: id(10000) };
  expect(isWitnessedCreateMatch([prior, match], match)).toBe(false);
});

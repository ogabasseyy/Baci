import { expect, it } from 'vitest';
import { fullFixture } from '../lib/brilstash/full/fixture';
import { stageFullCatalogue } from '../lib/brilstash/full/stage';
import { fullStageSchema } from './brilstash-full-stage';

it('accepts the seven-item baseline and strictly validates saved identities and diagnostics', () => {
  const s = stageFullCatalogue(fullFixture(0));
  expect(fullStageSchema.safeParse(s).success).toBe(true);
  for (const edit of [
    { digest: 'z'.repeat(64) },
    { pilotDigest: 'x' },
    { sourceTime: 'today' },
    { identities: { x: 'a'.repeat(63) } },
    { belowFloor: -1 },
    { belowFloor: 0.1 },
    { products: s.products.slice(1) },
    { extra: 1 },
    { rejected: [{ sourceRef: 'p', code: 'c', private: true }] },
  ]) {
    expect(fullStageSchema.safeParse({ ...s, ...edit }).success).toBe(false);
  }
});

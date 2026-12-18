import { expect, it } from 'vitest';
import { createEmptyControlState } from '../control-state';
import { rankSourceReadSchema } from './rank-source-read';

const base = { eventId: 'demo:event', control: createEmptyControlState(0, 0) };

it('accepts standings and positional reads using the exact version and suffix', () => {
  const standings = { ...base, kind: 'standings' };
  const positions = { ...base, kind: 'positions', bucket: '🎯ab', version: 0 };
  expect(rankSourceReadSchema.parse(standings)).toEqual(standings);
  expect(rankSourceReadSchema.parse(positions)).toEqual(positions);
});

it.each([
  { kind: 'positions' },
  { kind: 'positions', bucket: 'four', version: 5 },
  { kind: 'positions', bucket: 'a01', version: '5' },
  { kind: 'standings', eventId: '' },
])('rejects invalid rank source read %j', (incomplete) => {
  expect(
    rankSourceReadSchema.safeParse({ ...base, ...incomplete }).success
  ).toBe(false);
});

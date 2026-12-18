import { expect, it } from 'vitest';
import { resolveAnchor } from './resolve-anchor';

const room = { bed: ['king'], view: [], guests: [2] };
it('does not confuse the recommended room with the most recently inspected room', () => {
  const prior = {
    focusedIndex: 1,
    suggestion: { index: 0 },
    targets: [{ model: 'suite' }, { model: 'studio' }],
  };
  expect(
    resolveAnchor({ anchor: 'recommendation', reference: 1 }, prior)
  ).toBeNull();
  expect(resolveAnchor({ anchor: 'recommendation' }, prior)).toBe(0);
  expect(resolveAnchor({ anchor: 'focus' }, prior)).toBe(1);
  expect(resolveAnchor({ anchor: 'saved', reference: 0 }, prior)).toBe(0);
  expect(resolveAnchor({ anchor: 'saved' }, prior)).toBeNull();
});

it('binds an unindexed saved choice only when the saved set is a singleton', () => {
  const one = { targets: [room] };
  expect(resolveAnchor({ anchor: 'saved' }, one)).toBe(0);
  expect(resolveAnchor({ anchor: 'saved', reference: 1 }, one)).toBeNull();
  expect(resolveAnchor({ anchor: 'focus' }, one)).toBeNull();
  expect(resolveAnchor({ anchor: 'recommendation' }, one)).toBeNull();
  expect(
    resolveAnchor({ anchor: 'saved' }, { targets: [room, room] })
  ).toBeNull();
  expect(resolveAnchor({ anchor: 'saved' }, { targets: [] })).toBeNull();
});

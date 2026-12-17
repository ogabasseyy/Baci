import { expect, it } from 'vitest';
import { applyChoice, resolveAnchor } from './choice-transition';

const room = { bed: ['king'], view: [], guests: [2] };
const axes = {
  bed: ['king', 'twin'],
  view: ['city', 'sea'],
  guests: [1, 2, 3, 4],
};
it('applies the same operations to hotel options without interpreting guest prose', () => {
  const result = applyChoice({
    axes,
    previous: room,
    set: { view: ['sea'] },
    clear: ['bed'],
    temporary: { bed: ['king'], guests: [3] },
  });
  expect(result?.saved).toEqual({ bed: [], view: ['sea'], guests: [2] });
  expect(result?.query).toEqual(result?.saved);
  expect(room.bed).toEqual(['king']);
});
it('keeps a recommendation local to the query unless explicitly selected', () => {
  const result = applyChoice({
    axes,
    previous: room,
    temporary: { view: ['sea'] },
  });
  expect(result?.saved.view).toEqual([]);
  expect(result?.query.view).toEqual(['sea']);
});
it('rejects undefined capabilities, conflicting edits and excluded single choices', () => {
  expect(
    applyChoice({ axes, previous: room, set: { view: ['lake'] } })
  ).toBeNull();
  expect(
    applyChoice({
      axes,
      previous: room,
      set: { view: ['sea'] },
      clear: ['view'],
    })
  ).toBeNull();
  expect(
    applyChoice({ axes, previous: room, exclude: { bed: ['king'] } })
  ).toBeNull();
  expect(
    applyChoice({ axes, previous: room, exclude: { view: ['city'] } })?.saved
      .view
  ).toEqual(['sea']);
  expect(
    applyChoice({ axes, previous: room, set: { color: ['red'] } })
  ).toBeNull();
});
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

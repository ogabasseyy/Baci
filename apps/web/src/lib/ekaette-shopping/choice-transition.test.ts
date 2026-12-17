import { expect, it } from 'vitest';
import { applyChoice } from './choice-transition';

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

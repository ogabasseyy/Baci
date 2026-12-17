import { expect, it } from 'vitest';
import { actionSchema } from './ekaette-shopping-action';

it('allows a server-generated recheck only within the two saved slots', () => {
  const check = {
    intent: 'recheck',
    readAnchor: 'saved',
    priority: null,
    budget: null,
    targets: [],
    selectionIndex: 1,
  };
  expect(actionSchema.parse(check)).toMatchObject(check);
  expect(actionSchema.safeParse({ ...check, selectionIndex: 2 }).success).toBe(
    false
  );
});

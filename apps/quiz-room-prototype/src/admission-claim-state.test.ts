import { expect, it } from 'vitest';
import { type ClaimAction, changeClaim } from './admission-claim-state';

it('reserves an unused claim, commits a pending claim, and handles retry', () => {
  expect(changeClaim(undefined, 'reserve')).toBe('pending');
  expect(changeClaim('pending', 'reserve')).toBe('pending');
  expect(changeClaim('pending', 'commit')).toBe('committed');
  expect(changeClaim('pending', 'release')).toBe('released');
  expect(() => changeClaim(undefined, 'commit')).toThrow(
    'Missing admission reservation'
  );
});

it.each<ClaimAction>([
  'reserve',
  'release',
  'commit',
])('leaves a terminal claim unchanged on %s', (action) => {
  expect(changeClaim('committed', action)).toBe('committed');
  expect(changeClaim('released', action)).toBe('released');
});

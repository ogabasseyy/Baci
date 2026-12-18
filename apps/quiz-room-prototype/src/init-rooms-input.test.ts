import { expect, it } from 'vitest';
import {
  requireBoundedArray,
  requireInt,
  requireNonEmptyString,
} from './init-rooms-input';

it('normalizes strings and applies lengths after trimming', () => {
  expect(requireNonEmptyString(' a ', 'id', 1)).toBe('a');
  expect(() => requireNonEmptyString('  ', 'id')).toThrow(
    'id must be a non-empty string'
  );
  expect(() => requireNonEmptyString(' ab ', 'id', 1)).toThrow(
    'id exceeds max length (1)'
  );
});

it('enforces positive limits and nonempty bounded arrays', () => {
  expect(requireInt(0, 'index', 0)).toBe(0);
  expect(() => requireInt(0, 'maxEntrants', 1)).toThrow(
    'maxEntrants must be a positive integer'
  );
  expect(requireBoundedArray(['room'], 'roomIds', 1, 'rooms')).toEqual([
    'room',
  ]);
  expect(() => requireBoundedArray([], 'roomIds', 1, 'rooms')).toThrow(
    'roomIds must be an array of 1 to 1 rooms'
  );
});

import { expect, it, jest } from '@jest/globals';
import { safelyControlPlaylist } from './safely-control-playlist';

it('runs the supplied playlist operation once', () => {
  const control = jest.fn();

  safelyControlPlaylist(control);

  expect(control).toHaveBeenCalledTimes(1);
});

it('tolerates a playlist that the native runtime has already released', () => {
  expect(() =>
    safelyControlPlaylist(() => {
      throw new Error('Unable to find the native shared object');
    })
  ).not.toThrow();
});

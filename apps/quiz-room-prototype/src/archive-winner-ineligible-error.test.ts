import { expect, it } from 'vitest';
import { ArchiveWinnerIneligibleError } from './archive-winner-ineligible-error';

it('preserves the safe diagnostic and carries only an optional retry deadline', () => {
  const held = new ArchiveWinnerIneligibleError();
  expect(held.message).toBe('Staged archive winner is no longer eligible');
  expect(held.retryAfterMs).toBeUndefined();
  expect(new ArchiveWinnerIneligibleError(1_800_000_000_000).retryAfterMs).toBe(
    1_800_000_000_000
  );
});

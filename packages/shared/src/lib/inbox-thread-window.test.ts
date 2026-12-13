import { describe, expect, it } from 'vitest';
import {
  createEmptyInboxWindowSnapshot,
  isInboxWindowContinuous,
  snapshotInboxWindow,
} from './inbox-thread-window';

const ids = (nums: number[]) => nums.map((id) => ({ id }));

describe('inbox-thread-window (shared continuity primitives)', () => {
  it('treats uninitialized baseline or non-paginated refreshes as continuous', () => {
    const empty = createEmptyInboxWindowSnapshot();
    expect(
      isInboxWindowContinuous(empty, {
        messages: ids([10, 11]),
        hasOlder: true,
        nextBefore: 10,
      })
    ).toBe(true);

    const baseline = snapshotInboxWindow({
      messages: ids([81, 82]),
      hasOlder: true,
      nextBefore: 81,
    });
    expect(
      isInboxWindowContinuous(baseline, {
        messages: ids([121, 122]),
        hasOlder: false,
        nextBefore: null,
      })
    ).toBe(true);
  });

  it('detects overlapping, contiguous, and non-overlapping visible windows', () => {
    const baseline = snapshotInboxWindow({
      messages: ids([81, 82]),
      hasOlder: true,
      nextBefore: 81,
    });
    expect(
      isInboxWindowContinuous(baseline, {
        messages: ids([82, 83]),
        hasOlder: true,
        nextBefore: 82,
      })
    ).toBe(true);
    expect(
      isInboxWindowContinuous(baseline, {
        messages: ids([83, 84]),
        hasOlder: true,
        nextBefore: 83,
      })
    ).toBe(true);
    expect(
      isInboxWindowContinuous(baseline, {
        messages: ids([121, 122]),
        hasOlder: true,
        nextBefore: 121,
      })
    ).toBe(false);
  });

  it('detects gaps when a refresh returns an empty visible page with an advanced cursor', () => {
    const baseline = snapshotInboxWindow({
      messages: ids([81, 100]),
      hasOlder: true,
      nextBefore: 81,
    });

    // Empty refresh whose cursor sits right at maxId + 1 (no gap).
    expect(
      isInboxWindowContinuous(baseline, {
        messages: [],
        hasOlder: true,
        nextBefore: 101,
      })
    ).toBe(true);

    // Empty refresh with hidden IDs 121..180 skipping visible IDs 101..120.
    expect(
      isInboxWindowContinuous(baseline, {
        messages: [],
        hasOlder: true,
        nextBefore: 121,
      })
    ).toBe(false);

    // Subsequent empty or visible refresh after an empty snapshot preserves cursor tracking.
    const emptyWithCursor = snapshotInboxWindow({
      messages: [],
      hasOlder: true,
      nextBefore: 121,
    });
    expect(
      isInboxWindowContinuous(emptyWithCursor, {
        messages: [],
        hasOlder: true,
        nextBefore: 121,
      })
    ).toBe(true);
    expect(
      isInboxWindowContinuous(emptyWithCursor, {
        messages: [],
        hasOlder: true,
        nextBefore: 181,
      })
    ).toBe(false);
    expect(
      isInboxWindowContinuous(emptyWithCursor, {
        messages: ids([185]),
        hasOlder: true,
        nextBefore: 185,
      })
    ).toBe(false);
    expect(
      isInboxWindowContinuous(emptyWithCursor, {
        messages: ids([120, 125]),
        hasOlder: true,
        nextBefore: 120,
      })
    ).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import type { MerchantInboxMessage } from '@/schemas/merchant-inbox';
import {
  hasNonOverlappingMessageGap,
  mergeMessage,
  mergeUniqueMessages,
  snapshotWindow,
} from './merchant-inbox-thread-window';

function msg(id: number): MerchantInboxMessage {
  return {
    id,
    sender: 'customer',
    kind: 'text',
    text: `m${id}`,
    createdAt: new Date(1_800_000_000_000 + id * 1_000).toISOString(),
  };
}

describe('merchant-inbox-thread-window helpers', () => {
  it('merges messages uniquely in chronological order', () => {
    expect(mergeMessage([msg(2)], msg(1)).map((m) => m.id)).toEqual([1, 2]);
    expect(mergeMessage([msg(2)], msg(2)).map((m) => m.id)).toEqual([2]);
    expect(
      mergeUniqueMessages([msg(3), msg(1)], [msg(2), msg(3)]).map((m) => m.id)
    ).toEqual([1, 2, 3]);
  });

  it('detects non-overlapping gaps while treating contiguous and overlapping windows as continuous', () => {
    const baseline = snapshotWindow([msg(81), msg(82)]);
    expect(
      hasNonOverlappingMessageGap(baseline, [msg(82), msg(83)], true)
    ).toBe(false);
    expect(
      hasNonOverlappingMessageGap(baseline, [msg(83), msg(84)], true)
    ).toBe(false);
    expect(
      hasNonOverlappingMessageGap(baseline, [msg(121), msg(122)], false)
    ).toBe(false);
    expect(
      hasNonOverlappingMessageGap(baseline, [msg(121), msg(122)], true)
    ).toBe(true);
  });
});

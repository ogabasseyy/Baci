import { describe, expect, it } from 'vitest';
import type { InboxMessage, InboxThreadPage } from '@/schemas/merchant-inbox';
import {
  isWindowContinuous,
  mergeRefreshedFirstPage,
  snapshotWindow,
} from './inbox-thread-window';

function msg(id: number): InboxMessage {
  return {
    id,
    sender: 'customer',
    kind: 'text',
    text: `m${id}`,
    createdAt: new Date(1_800_000_000_000 + id * 1_000).toISOString(),
  };
}

function page(
  ids: number[],
  overrides: Partial<InboxThreadPage> = {}
): InboxThreadPage {
  return {
    conversation: {
      id: 7,
      status: 'open',
      unreadCount: 0,
      customerName: 'Dry Cherry',
      lastActivityAt: '2026-12-13T12:00:00Z',
      lastMessage: null,
    },
    messages: ids.map(msg),
    hasOlder: false,
    nextBefore: null,
    ...overrides,
  };
}

describe('inbox-thread-window', () => {
  it('distinguishes overlapping/contiguous refreshes from non-overlapping bursts', () => {
    const baseline = snapshotWindow([msg(81), msg(82)]);
    expect(
      isWindowContinuous(
        baseline,
        page([82, 83], { hasOlder: true, nextBefore: 82 })
      )
    ).toBe(true);
    expect(
      isWindowContinuous(
        baseline,
        page([83, 84], { hasOlder: true, nextBefore: 83 })
      )
    ).toBe(true);
    expect(
      isWindowContinuous(
        baseline,
        page([121, 122], { hasOlder: true, nextBefore: 121 })
      )
    ).toBe(false);
  });

  it('merges overlapping refreshes while preserving older pages and resets on non-overlapping bursts', () => {
    const first = page([81, 82, 83], { hasOlder: true, nextBefore: 81 });
    const older = page([76, 77], { hasOlder: false, nextBefore: null });
    const baseline = snapshotWindow(first.messages);

    const merged = mergeRefreshedFirstPage(
      { pages: [first, older], pageParams: [undefined, 81] },
      page([82, 83, 84], { hasOlder: true, nextBefore: 82 }),
      baseline
    );
    expect(merged.pages).toHaveLength(2);
    expect(merged.pages[0].messages.map((m) => m.id)).toEqual([81, 82, 83, 84]);
    expect(merged.pages[0].nextBefore).toBe(81);

    const reset = mergeRefreshedFirstPage(
      { pages: [first, older], pageParams: [undefined, 81] },
      page([121, 122], { hasOlder: true, nextBefore: 121 }),
      baseline
    );
    expect(reset.pages).toHaveLength(1);
    expect(reset.pages[0].messages.map((m) => m.id)).toEqual([121, 122]);
    expect(reset.pages[0].nextBefore).toBe(121);
  });
});

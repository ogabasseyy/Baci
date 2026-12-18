import { snapshotInboxWindow } from '@baci/shared';
import { describe, expect, it } from 'vitest';
import type { InboxMessage, InboxThreadPage } from '@/schemas/merchant-inbox';
import { mergeRefreshedFirstPage } from './inbox-thread-window';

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

describe('mergeRefreshedFirstPage', () => {
  it('retains a direct receipt only while its customer message remains loaded', () => {
    const conversation = { ...page([]).conversation, id: 4000000000001 };
    const first = page([1, 2], {
      conversation,
      ownershipToken: 'direct:4000000000001:1',
    });
    const refresh = (ids: number[]) =>
      mergeRefreshedFirstPage(
        { pages: [first], pageParams: [undefined] },
        page(ids, {
          hasOlder: true,
          nextBefore: ids[0],
          conversation,
          messages: ids.map((id) => ({ ...msg(id), sender: 'store' as const })),
        }),
        snapshotInboxWindow(first)
      ).pages[0];
    expect(refresh([2, 3]).ownershipToken).toBe(first.ownershipToken);
    expect(refresh([9, 10]).ownershipToken).toBeUndefined();
  });
  it('merges overlapping refreshes while preserving older pages and resets on non-overlapping bursts', () => {
    const first = page([81, 82, 83], { hasOlder: true, nextBefore: 81 });
    const older = page([76, 77], { hasOlder: false, nextBefore: null });
    const baseline = snapshotInboxWindow(first);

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

  it('resets cursor when an empty visible refresh has an advanced cursor', () => {
    const first = page([81, 100], { hasOlder: true, nextBefore: 81 });
    const baseline = snapshotInboxWindow(first);
    const emptyAdvanced = page([], { hasOlder: true, nextBefore: 121 });

    const reset = mergeRefreshedFirstPage(
      { pages: [first], pageParams: [undefined] },
      emptyAdvanced,
      baseline
    );
    expect(reset.pages).toHaveLength(1);
    expect(reset.pages[0].messages).toEqual([]);
    expect(reset.pages[0].nextBefore).toBe(121);
  });
});

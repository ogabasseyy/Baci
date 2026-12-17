import { describe, expect, it } from 'vitest';
import { advanceFeedObservationCursor } from './advance-feed-observation-cursor';
import {
  CURSOR,
  mapping,
  mappingDatabase,
} from './feed-observation.test-support';

const scope = {
  merchantId: 'merchant-1',
  shopId: 'shop-1',
  marketplaceKey: 'ng',
  feedId: 'feed-1',
};

describe('advanceFeedObservationCursor', () => {
  it('rotates every originally selected mapping without one unbounded ID filter', async () => {
    const selected = Array.from({ length: 201 }, (_, id) =>
      mapping({ id: `mapping-${id}` })
    );
    const unselected = mapping({ id: 'mapping-new' });
    const { supabase, update } = mappingDatabase([...selected, unselected]);

    const held = await advanceFeedObservationCursor(supabase, {
      ...scope,
      mappingIds: selected.map(({ id }) => id),
    });

    expect(held).toBe(201);
    expect(update).toHaveBeenCalledTimes(3);
    const changedCursor = selected[0]?.last_synced_at;
    expect(changedCursor).not.toBe(CURSOR);
    expect(selected.every((row) => row.last_synced_at === changedCursor)).toBe(
      true
    );
    expect(unselected.last_synced_at).toBe(CURSOR);
  });

  it('does not report a held count or continue updating after a partial cursor write error', async () => {
    const selected = Array.from({ length: 201 }, (_, id) =>
      mapping({ id: `mapping-${id}` })
    );
    const { supabase, update } = mappingDatabase(selected, 2);

    const held = await advanceFeedObservationCursor(supabase, {
      ...scope,
      mappingIds: selected.map(({ id }) => id),
    });

    expect(held).toBeNull();
    expect(update).toHaveBeenCalledTimes(2);
    expect(
      selected.filter((row) => row.last_synced_at !== CURSOR)
    ).toHaveLength(100);
    expect(
      selected.every(
        (row) =>
          row.last_feed_id === scope.feedId && row.sync_status === 'pending'
      )
    ).toBe(true);
  });
});

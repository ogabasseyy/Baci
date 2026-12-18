import { describe, expect, it } from 'vitest';
import {
  consumeOrderCartCleanupInState,
  markOrderCartCleanedInState,
  ORDER_CART_CLEANUP_MAX_ENTRIES,
  ORDER_CART_CLEANUP_TTL_MS,
  parseOrderCartCleanupState,
  recordOrderCartCleanupInState,
  resolveOrderCartCleanupAction,
  serializeOrderCartCleanupState,
} from './order-cart-cleanup';

describe('order-cart-cleanup shared state machine', () => {
  it('isolates concurrent partial and full orders and stays idempotent on repeat consume', () => {
    const now = 1_700_000_000_000;
    let state = parseOrderCartCleanupState(null, now);
    state = recordOrderCartCleanupInState(
      state,
      ['order-partial', 'ref-partial'],
      ['line-prepaid'],
      true,
      now
    );
    state = recordOrderCartCleanupInState(
      state,
      ['order-full', 'ref-full'],
      ['line-prepaid', 'line-pod'],
      false,
      now
    );

    const first = consumeOrderCartCleanupInState(state, ['ref-partial']);
    expect(first.changed).toBe(true);
    expect(first.outcome).toEqual({
      status: 'subset',
      lineIds: ['line-prepaid'],
    });

    // Re-consuming the same reference stays already_cleaned
    const repeat = consumeOrderCartCleanupInState(first.nextState, [
      'ref-partial',
    ]);
    expect(repeat.changed).toBe(false);
    expect(repeat.outcome).toEqual({ status: 'already_cleaned' });

    // Second order remains intact and resolves as full
    const second = consumeOrderCartCleanupInState(first.nextState, [
      'order-full',
    ]);
    expect(second.changed).toBe(true);
    expect(second.outcome).toEqual({ status: 'full' });
  });

  it('converts expired subset entries into safe expired tombstones that never fall back to clear_all on local carts', () => {
    const t0 = 1_700_000_000_000;
    let state = parseOrderCartCleanupState(null, t0);
    state = recordOrderCartCleanupInState(
      state,
      ['order-old'],
      ['line-1'],
      true,
      t0
    );
    state = recordOrderCartCleanupInState(
      state,
      ['order-fresh'],
      ['line-2'],
      true,
      t0 + ORDER_CART_CLEANUP_TTL_MS
    );
    const raw = serializeOrderCartCleanupState(state);

    const parsed = parseOrderCartCleanupState(
      raw,
      t0 + ORDER_CART_CLEANUP_TTL_MS + 1
    );
    expect(parsed.pending['order-old']).toEqual({ kind: 'expired' });
    expect(parsed.pending['order-fresh']).toEqual(
      expect.objectContaining({ kind: 'subset', lineIds: ['line-2'] })
    );

    const consumed = consumeOrderCartCleanupInState(parsed, ['order-old']);
    expect(consumed.changed).toBe(true);
    expect(consumed.outcome).toEqual({ status: 'expired' });
    expect(
      resolveOrderCartCleanupAction(consumed.outcome, {
        sharedCartEnabled: false,
      })
    ).toEqual({ action: 'noop' });
    expect(
      resolveOrderCartCleanupAction(consumed.outcome, {
        sharedCartEnabled: true,
      })
    ).toEqual({ action: 'refresh_shared' });
  });

  it('resolves cleanup actions consistently for local vs shared carts', () => {
    expect(
      resolveOrderCartCleanupAction(
        { status: 'already_cleaned' },
        { sharedCartEnabled: false }
      )
    ).toEqual({ action: 'noop' });
    expect(
      resolveOrderCartCleanupAction(
        { status: 'subset', lineIds: ['l1'] },
        { sharedCartEnabled: false }
      )
    ).toEqual({ action: 'remove_lines', lineIds: ['l1'] });
    expect(
      resolveOrderCartCleanupAction(
        { status: 'subset', lineIds: ['l1'] },
        { sharedCartEnabled: true }
      )
    ).toEqual({ action: 'refresh_shared' });
    expect(
      resolveOrderCartCleanupAction(
        { status: 'unknown' },
        { sharedCartEnabled: true }
      )
    ).toEqual({ action: 'refresh_shared' });
    expect(
      resolveOrderCartCleanupAction(
        { status: 'unknown' },
        { sharedCartEnabled: false }
      )
    ).toEqual({ action: 'clear_all' });
    expect(
      resolveOrderCartCleanupAction(
        { status: 'full' },
        { sharedCartEnabled: true }
      )
    ).toEqual({ action: 'clear_all' });
  });

  it('marks orders cleaned explicitly without disturbing other pending orders', () => {
    const now = 1_700_000_000_000;
    let state = parseOrderCartCleanupState(null, now);
    state = recordOrderCartCleanupInState(state, ['o1'], ['l1'], true, now);
    state = recordOrderCartCleanupInState(state, ['o2'], ['l2'], true, now);
    state = markOrderCartCleanedInState(state, ['o1']);

    expect(consumeOrderCartCleanupInState(state, ['o1']).outcome).toEqual({
      status: 'already_cleaned',
    });
    expect(consumeOrderCartCleanupInState(state, ['o2']).outcome).toEqual({
      status: 'subset',
      lineIds: ['l2'],
    });
  });

  it('preserves non-destructive cleanup when a partial subset is evicted at max capacity while allowing newer full orders', () => {
    const now = 1_700_000_000_000;
    let state = parseOrderCartCleanupState(null, now);
    state = recordOrderCartCleanupInState(
      state,
      ['order-early-subset'],
      ['line-prepaid-1'],
      true,
      now
    );
    for (let i = 0; i < ORDER_CART_CLEANUP_MAX_ENTRIES; i += 1) {
      state = recordOrderCartCleanupInState(
        state,
        [`order-later-${i}`],
        [`line-${i}`],
        false,
        now + i + 1
      );
      state = parseOrderCartCleanupState(
        serializeOrderCartCleanupState(state),
        now + i + 1
      );
    }

    expect(state.pending['order-early-subset']).toBeUndefined();
    expect(state.subsetEvicted).toBe(true);

    // Evicted partial order must NOT escalate to clear_all on local carts
    const evicted = consumeOrderCartCleanupInState(state, [
      'order-early-subset',
    ]);
    expect(evicted.outcome).toEqual({ status: 'expired' });
    expect(
      resolveOrderCartCleanupAction(evicted.outcome, {
        sharedCartEnabled: false,
      })
    ).toEqual({ action: 'noop' });
    expect(
      resolveOrderCartCleanupAction(evicted.outcome, {
        sharedCartEnabled: true,
      })
    ).toEqual({ action: 'refresh_shared' });

    // Newer explicitly recorded full order still clears normally
    const latestFull = consumeOrderCartCleanupInState(state, [
      `order-later-${ORDER_CART_CLEANUP_MAX_ENTRIES - 1}`,
    ]);
    expect(latestFull.outcome).toEqual({ status: 'full' });
    expect(
      resolveOrderCartCleanupAction(latestFull.outcome, {
        sharedCartEnabled: false,
      })
    ).toEqual({ action: 'clear_all' });
  });

  it('fails closed on partial subset records with empty or whitespace-only lineIds instead of escalating to full', () => {
    const now = 1_700_000_000_000;
    let state = parseOrderCartCleanupState(null, now);
    state = recordOrderCartCleanupInState(
      state,
      ['order-empty-subset'],
      ['   ', ''],
      true,
      now
    );

    const consumed = consumeOrderCartCleanupInState(state, [
      'order-empty-subset',
    ]);
    expect(consumed.outcome).toEqual({ status: 'expired' });
    expect(
      resolveOrderCartCleanupAction(consumed.outcome, {
        sharedCartEnabled: false,
      })
    ).toEqual({ action: 'noop' });
  });

  it('preserves non-destructive replay safety when completed-order markers are pruned past capacity', () => {
    const now = 1_700_000_000_000;
    let state = parseOrderCartCleanupState(null, now);
    state = recordOrderCartCleanupInState(
      state,
      ['order-cleaned-subset'],
      ['line-prepaid-1'],
      true,
      now
    );
    state = consumeOrderCartCleanupInState(state, [
      'order-cleaned-subset',
    ]).nextState;
    state = parseOrderCartCleanupState(
      serializeOrderCartCleanupState(state),
      now
    );

    // Record and clean 20 newer orders so the earlier completed marker is pruned
    for (let i = 0; i < ORDER_CART_CLEANUP_MAX_ENTRIES; i += 1) {
      const key = `order-newer-${i}`;
      state = recordOrderCartCleanupInState(
        state,
        [key],
        [`line-${i}`],
        false,
        now + i + 1
      );
      state = consumeOrderCartCleanupInState(state, [key]).nextState;
      state = parseOrderCartCleanupState(
        serializeOrderCartCleanupState(state),
        now + i + 1
      );
    }

    expect(state.cleaned).not.toContain('order-cleaned-subset');
    expect(state.subsetEvicted).toBe(true);

    // Revisiting the pruned order's success page must NOT escalate to clear_all
    const revisit = consumeOrderCartCleanupInState(state, [
      'order-cleaned-subset',
    ]);
    expect(revisit.outcome).toEqual({ status: 'expired' });
    expect(
      resolveOrderCartCleanupAction(revisit.outcome, {
        sharedCartEnabled: false,
      })
    ).toEqual({ action: 'noop' });
    expect(
      resolveOrderCartCleanupAction(revisit.outcome, {
        sharedCartEnabled: true,
      })
    ).toEqual({ action: 'refresh_shared' });
  });
});

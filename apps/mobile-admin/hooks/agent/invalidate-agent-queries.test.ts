import type { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import {
  invalidateMerchantAgentOrderQueries,
  invalidateMerchantAgentProductQueries,
} from './invalidate-agent-queries';

describe('invalidate-agent-queries', () => {
  it('invalidates order, inventory, and detail caches after order mutations', () => {
    const invalidateQueries = vi.fn();
    const qc = { invalidateQueries } as unknown as QueryClient;

    invalidateMerchantAgentOrderQueries(qc, 'o-1');
    const keys = invalidateQueries.mock.calls.map(
      (call) => (call[0] as { queryKey: string[] }).queryKey[0]
    );
    expect(keys).toEqual([
      'orders',
      'order-counts',
      'dashboard-stats',
      'revenue-chart',
      'top-products',
      'products',
      'product',
      'inventory-stats',
      'order',
    ]);
  });

  it('invalidates product list, stats, and optional detail caches after product mutations', () => {
    const invalidateQueries = vi.fn();
    const qc = { invalidateQueries } as unknown as QueryClient;

    invalidateMerchantAgentProductQueries(qc, 'p-1');
    const keys = invalidateQueries.mock.calls.map(
      (call) => (call[0] as { queryKey: string[] }).queryKey[0]
    );
    expect(keys).toEqual([
      'products',
      'inventory-stats',
      'dashboard-stats',
      'product',
    ]);
  });
});

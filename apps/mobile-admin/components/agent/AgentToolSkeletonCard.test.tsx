import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: LIGHT_COLORS, isDark: false }),
}));

import { AgentToolSkeletonCard } from './AgentToolSkeletonCard';

describe('AgentToolSkeletonCard', () => {
  it('renders known tool labels and falls back for unknown tool names', () => {
    const { rerender } = render(
      <AgentToolSkeletonCard toolName="getDailyBriefing" input={undefined} />
    );
    expect(screen.getByText('Building your daily briefing...')).toBeTruthy();

    rerender(
      <AgentToolSkeletonCard toolName="customExperimentalTool" input={null} />
    );
    expect(
      screen.getByText('Working on customExperimentalTool...')
    ).toBeTruthy();
  });

  it('describes partial and full listOrders filter inputs cleanly', () => {
    const { rerender } = render(
      <AgentToolSkeletonCard
        toolName="listOrders"
        input={{
          paymentStatus: 'partially_paid',
          shippingStatus: 'out_for_delivery',
          search: '  Ada  ',
        }}
      />
    );
    expect(screen.getByText('Fetching your orders...')).toBeTruthy();
    expect(
      screen.getByText('Filter: partially paid · out for_delivery · "Ada"')
    ).toBeTruthy();

    rerender(<AgentToolSkeletonCard toolName="listOrders" input={{}} />);
    expect(screen.queryByText(/^Filter:/)).toBeNull();
  });

  it('describes searchProducts query and lowStockOnly inputs', () => {
    const { rerender } = render(
      <AgentToolSkeletonCard
        toolName="searchProducts"
        input={{ query: ' iPhone 15 ' }}
      />
    );
    expect(screen.getByText('Searching your inventory...')).toBeTruthy();
    expect(screen.getByText('Query: "iPhone 15"')).toBeTruthy();

    rerender(
      <AgentToolSkeletonCard
        toolName="searchProducts"
        input={{ lowStockOnly: true }}
      />
    );
    expect(screen.getByText('Filter: low stock items')).toBeTruthy();

    rerender(
      <AgentToolSkeletonCard
        toolName="searchProducts"
        input={{ query: '   ', lowStockOnly: false }}
      />
    );
    expect(screen.queryByText(/^Query:/)).toBeNull();
    expect(screen.queryByText(/^Filter:/)).toBeNull();
  });
});

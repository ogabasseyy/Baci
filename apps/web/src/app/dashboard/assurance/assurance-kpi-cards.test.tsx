import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AssuranceKpiCards } from './assurance-kpi-cards';

describe('AssuranceKpiCards', () => {
  const kpis = {
    needsActivation: 2,
    pendingInspection: 4,
    activeClaims: 1,
    expiringSoon: 1,
    activePolicies: 26,
    inTransit: 2,
    needsAttention: 3,
  };

  it('renders all KPI counts and secondary filter badges', () => {
    render(
      <AssuranceKpiCards
        kpis={kpis}
        activeFilter="all"
        onSelectFilter={vi.fn()}
      />
    );

    expect(screen.getByText('Needs Activation')).toBeTruthy();
    expect(screen.getByText('26')).toBeTruthy();
    expect(screen.getByText('In Transit')).toBeTruthy();
    expect(screen.getByText('Needs Attention')).toBeTruthy();
  });

  it('toggles selected filter on card click and resets on second click', () => {
    const onSelect = vi.fn();
    const { rerender } = render(
      <AssuranceKpiCards
        kpis={kpis}
        activeFilter="all"
        onSelectFilter={onSelect}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Needs Activation/i }));
    expect(onSelect).toHaveBeenCalledWith('needs_activation');

    rerender(
      <AssuranceKpiCards
        kpis={kpis}
        activeFilter="needs_activation"
        onSelectFilter={onSelect}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Needs Activation/i }));
    expect(onSelect).toHaveBeenLastCalledWith('all');
  });
});

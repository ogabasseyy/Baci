import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ENGINE_GRID_EMPTY_BODY,
  DEFAULT_ENGINE_GRID_EMPTY_HEADING,
  EngineProductGridEmptyState,
} from './EngineProductGridEmptyState';

describe('EngineProductGridEmptyState', () => {
  it('renders default empty-state copy and triggers filter reset', () => {
    const onResetFilters = vi.fn();

    render(<EngineProductGridEmptyState onResetFilters={onResetFilters} />);

    expect(
      screen.getByText(DEFAULT_ENGINE_GRID_EMPTY_HEADING)
    ).toBeInTheDocument();
    expect(
      screen.getByText(DEFAULT_ENGINE_GRID_EMPTY_BODY)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reset Filters' }));
    expect(onResetFilters).toHaveBeenCalledTimes(1);
  });

  it('renders trimmed custom heading and body and falls back for blank strings', () => {
    const { rerender } = render(
      <EngineProductGridEmptyState
        heading="  No phones match right now  "
        body="  Reset your filters to explore all devices.  "
        onResetFilters={vi.fn()}
      />
    );

    expect(screen.getByText('No phones match right now')).toBeInTheDocument();
    expect(
      screen.getByText('Reset your filters to explore all devices.')
    ).toBeInTheDocument();

    rerender(
      <EngineProductGridEmptyState
        heading="   "
        body="   "
        onResetFilters={vi.fn()}
      />
    );

    expect(
      screen.getByText(DEFAULT_ENGINE_GRID_EMPTY_HEADING)
    ).toBeInTheDocument();
    expect(
      screen.getByText(DEFAULT_ENGINE_GRID_EMPTY_BODY)
    ).toBeInTheDocument();
  });
});

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SearchSortSelect } from './search-sort-select';

describe('search sort select', () => {
  it('shows the selected sort label and commits a new sort order', () => {
    const onSortChange = vi.fn();
    render(
      <SearchSortSelect
        sort="price_asc"
        pending={false}
        onSortChange={onSortChange}
      />
    );
    expect(screen.getByText('Sort: Price: low to high')).toBeInTheDocument();
    const select = screen.getByLabelText('Sort by');
    expect(select).toHaveAttribute('id');
    expect(select.getAttribute('id')).toBeTruthy();
    expect(select).toHaveAttribute('name', 'sort');
    fireEvent.change(select, {
      target: { value: 'newest' },
    });
    expect(onSortChange).toHaveBeenCalledWith('newest');
  });
  it('announces pending navigation instead of the sort label', () => {
    render(
      <SearchSortSelect sort="relevance" pending onSortChange={() => {}} />
    );
    expect(screen.getByText('Updating results…')).toBeInTheDocument();
  });
  it('falls back to Relevance when given an unknown sort value', () => {
    render(
      <SearchSortSelect
        sort={'unknown_sort' as never}
        pending={false}
        onSortChange={() => {}}
      />
    );
    expect(screen.getByText('Sort: Relevance')).toBeInTheDocument();
  });
});

import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PaidOrderChangeItemSelection } from './PaidOrderChangeItemSelection';

vi.mock('@/hooks/useTheme', async () => {
  const { COLORS } = await import('@/constants/theme');
  return { useTheme: () => ({ colors: COLORS }) };
});
vi.mock('./PaidOrderReplacementPicker', () => ({
  PaidOrderReplacementPicker: ({ lineId }: { lineId: string }) => (
    <span>{lineId}</span>
  ),
}));

it('selects which line to replace and supplies its ID to the search', () => {
  const props = {
    orderId: 'order',
    items: [
      { id: 'line-1', name: 'Tecno Pop 10' },
      { id: 'line-2', name: 'Tecno Pop 20' },
    ],
    lineId: 'line-1',
    search: '',
    busy: false,
    disabled: false,
    onLineChange: vi.fn(),
    onSearchChange: vi.fn(),
    onSelect: vi.fn(),
  };
  const { rerender } = render(<PaidOrderChangeItemSelection {...props} />);
  expect(screen.getByText('line-1')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Tecno Pop 20' }));
  expect(props.onLineChange).toHaveBeenCalledExactlyOnceWith('line-2');
  rerender(<PaidOrderChangeItemSelection {...props} lineId="line-2" />);
  expect(screen.getByText('line-2')).toBeInTheDocument();
});

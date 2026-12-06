import '@testing-library/jest-dom/vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { AmendmentReplacement } from '@/lib/paid-order-amendment-api';
import { PaidOrderReplacementPicker } from './PaidOrderReplacementPicker';

const { search } = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock('@/lib/paid-order-amendment-api', () => ({
  paidOrderAmendment: { search },
}));
vi.mock('@/hooks/useTheme', async () => {
  const { COLORS } = await import('@/constants/theme');
  return { useTheme: () => ({ colors: COLORS }) };
});

const replacement: AmendmentReplacement = {
  id: 'replacement',
  kind: 'variant',
  label: 'Tecno Pop 20',
};

function pickerProps() {
  return {
    orderId: 'order',
    lineId: 'line',
    currentName: 'Tecno Pop 10',
    search: '',
    disabled: false,
    busy: false,
    onSearchChange: vi.fn(),
    onSelect: vi.fn(),
  };
}

it('offers retry after a failed lookup and selects the returned replacement', async () => {
  search.mockReset();
  search.mockRejectedValueOnce(new Error('Catalog is unavailable'));
  search.mockResolvedValueOnce([replacement]);
  const props = pickerProps();
  render(<PaidOrderReplacementPicker {...props} />);
  expect(await screen.findByText('Catalog is unavailable')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry search' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Tecno Pop 20' }));
  expect(props.onSelect).toHaveBeenCalledExactlyOnceWith(replacement);
});

it('aborts a pending search and ignores its results after the query changes', async () => {
  search.mockReset();
  let finish: (entries: AmendmentReplacement[]) => void = () => undefined;
  const old = new Promise<AmendmentReplacement[]>((resolve) => {
    finish = resolve;
  });
  search.mockReturnValueOnce(old).mockResolvedValueOnce([replacement]);
  const props = pickerProps();
  const { rerender, unmount } = render(
    <PaidOrderReplacementPicker {...props} />
  );
  await waitFor(() => expect(search).toHaveBeenCalledTimes(1));
  const firstSignal = search.mock.calls[0][3] as AbortSignal;
  rerender(<PaidOrderReplacementPicker {...props} search="Pop 20" />);
  expect(firstSignal.aborted).toBe(true);
  expect(await screen.findByText(replacement.label)).toBeInTheDocument();
  await act(async () => {
    finish([{ ...replacement, label: 'Stale result' }]);
  });
  expect(screen.queryByText('Stale result')).not.toBeInTheDocument();
  expect(screen.getByText(replacement.label)).toBeInTheDocument();
  const lastSignal = search.mock.calls[1][3] as AbortSignal;
  unmount();
  expect(lastSignal.aborted).toBe(true);
});

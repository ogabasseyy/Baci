import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PaidOrderChangeSheetHeader } from './PaidOrderChangeSheetHeader';

vi.mock('@/hooks/useTheme', async () => {
  const { COLORS } = await import('@/constants/theme');
  return { useTheme: () => ({ colors: COLORS }) };
});

it('prevents closing the sheet while a change is being submitted', () => {
  const onClose = vi.fn();
  const title = 'Review replacement';
  const { rerender } = render(
    <PaidOrderChangeSheetHeader title={title} busy onClose={onClose} />
  );
  expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onClose).not.toHaveBeenCalled();
  rerender(
    <PaidOrderChangeSheetHeader title={title} busy={false} onClose={onClose} />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

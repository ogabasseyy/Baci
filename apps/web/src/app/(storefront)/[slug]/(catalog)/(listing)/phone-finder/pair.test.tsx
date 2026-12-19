import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { phone, pro } from './fixtures';
import { Comparison } from './pair';

it('compares different specs and allows replacing an offer', () => {
  const choose = vi.fn();
  render(<Comparison pair={[phone, pro]} choose={choose} />);
  expect(screen.getByText('RAM')).toBeVisible();
  expect(screen.queryByText('Storage')).toBeNull();
  fireEvent.click(screen.getByText('All specs'));
  expect(screen.getByText('Storage')).toBeVisible();
  fireEvent.click(screen.getAllByText('Change')[1]);
  expect(choose).toHaveBeenCalledWith(1);
});

import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { TrackOrderProgress } from './track-order-progress';

it.each([
  ['awaiting_payment', 'Awaiting payment'],
  ['payment_failed', 'Payment failed'],
])('shows %s without any fulfilled delivery steps', (status, label) => {
  render(<TrackOrderProgress status={status} latestUpdate="Today" />);

  expect(screen.getByRole('status', { name: label })).toBeInTheDocument();
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
});

it('advances to processing for a confirmed paid order', () => {
  render(<TrackOrderProgress status="confirmed" latestUpdate="Today" />);
  expect(screen.getByRole('progressbar')).toHaveAttribute(
    'aria-valuetext',
    'Processing'
  );
});

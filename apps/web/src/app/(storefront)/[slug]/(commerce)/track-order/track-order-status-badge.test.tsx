import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { TrackOrderStatusBadge } from './track-order-status-badge';

it.each([
  ['awaiting_payment', 'Awaiting payment'],
  ['payment_failed', 'Payment failed'],
])('formats the public %s key as a readable badge', (status, label) => {
  render(<TrackOrderStatusBadge status={status} />);
  expect(screen.getByText(label)).toBeInTheDocument();
});

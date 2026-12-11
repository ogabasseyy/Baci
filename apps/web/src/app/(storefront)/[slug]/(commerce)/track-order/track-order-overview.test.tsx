import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TrackOrderOverview } from './track-order-overview';
import { trackedOrderData } from './track-order-presentation.test-utils';

it('shows an unpaid order creation date without placed progress', () => {
  render(
    <TrackOrderOverview
      orderData={trackedOrderData()}
      trackingToken={null}
      onCancelled={vi.fn()}
    />
  );

  expect(screen.getByText(/^Created on/)).toBeInTheDocument();
  expect(
    screen.getByRole('status', { name: 'Awaiting payment' })
  ).toBeVisible();
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
});

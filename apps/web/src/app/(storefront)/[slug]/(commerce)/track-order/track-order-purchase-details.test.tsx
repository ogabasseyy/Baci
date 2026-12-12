import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { trackedOrderData } from './track-order-presentation.test-utils';
import { TrackOrderPurchaseDetails } from './track-order-purchase-details';

it('keeps customer shipping details and merchant support visible', () => {
  render(<TrackOrderPurchaseDetails orderData={trackedOrderData()} />);
  expect(screen.getByText('1 Main Street')).toBeVisible();
  expect(
    screen.getByRole('link', { name: 'help@example.com' })
  ).toHaveAttribute('href', 'mailto:help@example.com');
});

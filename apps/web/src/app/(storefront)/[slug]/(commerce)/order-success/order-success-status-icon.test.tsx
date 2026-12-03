import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { OrderSuccessStatusIcon } from './order-success-status-icon';

it.each([
  [true, false, false, 'bg-green-100', 'text-green-600'],
  [false, true, false, 'bg-amber-100', 'text-amber-600'],
  [false, true, true, 'bg-amber-100', 'text-amber-600'],
  [false, false, false, 'bg-store-secondary', 'text-store-secondary-text'],
] as const)('renders the matching visual state for validated=%s recovery=%s expired=%s', (hasValidatedOrder, hasRecoveryState, hasExpiredLinkState, background, iconClass) => {
  const { container } = render(
    <OrderSuccessStatusIcon
      hasExpiredLinkState={hasExpiredLinkState}
      hasValidatedOrder={hasValidatedOrder}
      hasRecoveryState={hasRecoveryState}
    />
  );
  expect(container.firstElementChild).toHaveClass(background);
  expect(container.querySelector('svg')).toHaveClass(iconClass);
  if (hasRecoveryState) {
    expect(container.querySelector('svg')).not.toHaveClass('animate-spin');
  }
});

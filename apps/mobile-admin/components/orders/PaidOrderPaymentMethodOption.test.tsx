import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { COLORS } from '@/constants/theme';
import { PaidOrderPaymentMethodOption } from './PaidOrderPaymentMethodOption';

it('shows the selected payment method and blocks unavailable options', () => {
  const onPress = vi.fn();
  const props = {
    label: 'POS',
    icon: 'calculator-outline' as const,
    colors: COLORS,
    selected: true,
    onPress,
  };
  const { rerender } = render(
    <PaidOrderPaymentMethodOption {...props} expanded disabled={false} />
  );
  const menu = screen.getByRole('button', { name: 'Payment method' });
  expect(menu).toHaveTextContent('POS');
  fireEvent.click(menu);
  expect(onPress).toHaveBeenCalledTimes(1);
  rerender(<PaidOrderPaymentMethodOption {...props} disabled />);
  fireEvent.click(screen.getByRole('button', { name: 'POS' }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

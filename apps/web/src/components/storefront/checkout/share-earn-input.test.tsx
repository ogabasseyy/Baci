import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DiscountCodeInput } from './discount-code-input';

const rpc = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ data: 'Case', error: null })
);
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/hooks/use-currency', () => ({
  useCurrencyWithCountry: () => ({ formatCurrencyCompact: String }),
}));
it('clears a previously quoted gift when the qualifying product changes', async () => {
  const props = {
    merchantId: 'shop',
    cartTotal: 5000,
    onApply: vi.fn(),
    onRemove: vi.fn(),
    shareEarn: true,
  };
  const { rerender } = render(
    <DiscountCodeInput {...props} productIds={['phone']} />
  );
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '@ada' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  await waitFor(() => expect(props.onApply).toHaveBeenCalled());
  const appliedDiscount = props.onApply.mock.calls[0][0];
  expect(appliedDiscount.description).toContain('Free Case');
  rerender(
    <DiscountCodeInput
      {...props}
      productIds={['tablet']}
      appliedDiscount={appliedDiscount}
    />
  );
  expect(props.onRemove).toHaveBeenCalled();
});

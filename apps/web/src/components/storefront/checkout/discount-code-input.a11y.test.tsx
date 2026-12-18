import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DiscountCodeInput } from './discount-code-input';

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

describe('DiscountCodeInput form accessibility', () => {
  it('associates an explicit label, id, and name with the discount code input', () => {
    render(
      <DiscountCodeInput
        merchantId="merchant-1"
        cartTotal={5000}
        onApply={vi.fn()}
        onRemove={vi.fn()}
      />
    );

    const input = screen.getByLabelText('Discount code');
    expect(input).toHaveAttribute('id');
    expect(input.getAttribute('id')).toBeTruthy();
    expect(input).toHaveAttribute('name', 'discountCode');
  });
});

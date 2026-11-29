import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FirstProductSuccessCard } from './first-product-success-card';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('FirstProductSuccessCard', () => {
  it('renders product confirmation, add-another link, and dismiss button', () => {
    const onDismiss = vi.fn();

    render(
      <FirstProductSuccessCard
        merchantId="merchant-1"
        onDismiss={onDismiss}
        productName="Ankara Dress"
      />
    );

    expect(
      screen.getByText(/Ankara Dress.*is now live in your catalog/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Add another product/i })
    ).toHaveAttribute('href', '/dashboard/products/add');

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

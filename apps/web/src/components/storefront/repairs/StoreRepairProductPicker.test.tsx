import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StoreRepairProductPicker } from './StoreRepairProductPicker';

vi.mock('next/image', () => ({ default: () => null }));
vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.ComponentProps<'a'>) => (
    <a {...props}>{children}</a>
  ),
}));
const devices = Array.from({ length: 26 }, (_, index) => ({
  kind: 'store-product' as const,
  productId: `product-${index}`,
  displayName: `Phone ${index}`,
  deviceType: 'Smartphone' as const,
  imageUrl: null,
  brand: index === 25 ? 'Samsung' : 'Apple',
}));
describe('store product repair picker', () => {
  it('renders a bounded batch, searches all devices and carries the actual product identifier to booking', () => {
    render(
      <StoreRepairProductPicker devices={devices} basePath="/ogabassey" />
    );
    expect(screen.queryByRole('link', { name: /Phone 25/ })).toBeNull();
    fireEvent.change(
      screen.getByRole('searchbox', { name: 'Search devices' }),
      { target: { value: 'Phone 25' } }
    );
    expect(screen.getByRole('link', { name: /Phone 25/ })).toHaveAttribute(
      'href',
      '/ogabassey/repair?product=product-25'
    );
    expect(
      screen.queryByRole('button', { name: 'Load more devices' })
    ).toBeNull();
  });
  it('exposes brands from beyond the first rendered batch', () => {
    render(<StoreRepairProductPicker devices={devices} basePath="" />);
    fireEvent.click(screen.getByRole('button', { name: 'Samsung' }));
    expect(screen.getByRole('link', { name: /Phone 25/ })).toHaveAttribute(
      'href',
      '/repair?product=product-25'
    );
    expect(screen.queryByRole('link', { name: /Phone 0 / })).toBeNull();
  });
});

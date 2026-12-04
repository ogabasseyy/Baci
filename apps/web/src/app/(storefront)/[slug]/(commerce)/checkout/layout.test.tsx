import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CheckoutLayout from './layout';

const gate = vi.hoisted(() => vi.fn());

vi.mock('./checkout-recording-gate', () => ({
  CheckoutRecordingGate: (props: { params: unknown }) => {
    gate(props.params);
    return null;
  },
}));

describe('storefront checkout layout', () => {
  it('renders the page and gives the recording gate the route params', () => {
    const params = Promise.resolve({ slug: 'ogabassey' });

    render(
      <CheckoutLayout params={params}>
        <p>checkout page</p>
      </CheckoutLayout>
    );

    expect(screen.getByText('checkout page')).toBeInTheDocument();
    expect(gate).toHaveBeenCalledWith(params);
  });
});

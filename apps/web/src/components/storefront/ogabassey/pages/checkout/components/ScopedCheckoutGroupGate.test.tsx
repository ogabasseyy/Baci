import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  getScopedCheckoutGroupGateFallback,
  ScopedCheckoutGroupGate,
} from './ScopedCheckoutGroupGate';

describe('ScopedCheckoutGroupGate', () => {
  it('renders loading copy for scoped POD checkout without fallback buttons', () => {
    render(
      <ScopedCheckoutGroupGate
        status="loading"
        group="pod"
        onReturnToCart={vi.fn()}
        onPayAllOnline={vi.fn()}
      />
    );

    expect(
      screen.getByRole('heading', { name: /preparing your pay on delivery items/i })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /return to cart/i })
    ).not.toBeInTheDocument();
  });

  it('renders error recovery buttons and invokes return-to-cart and pay-all-online callbacks', () => {
    const onReturnToCart = vi.fn();
    const onPayAllOnline = vi.fn();

    render(
      <ScopedCheckoutGroupGate
        status="error"
        group="prepaid"
        onReturnToCart={onReturnToCart}
        onPayAllOnline={onPayAllOnline}
      />
    );

    expect(
      screen.getByRole('heading', {
        name: /couldn't verify your checkout group/i,
      })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /return to cart/i }));
    fireEvent.click(
      screen.getByRole('button', { name: /pay for all online/i })
    );

    expect(onReturnToCart).toHaveBeenCalledTimes(1);
    expect(onPayAllOnline).toHaveBeenCalledTimes(1);
  });

  it('returns null from getScopedCheckoutGroupGateFallback when unblocked or resuming an order', () => {
    expect(
      getScopedCheckoutGroupGateFallback({
        scopedGroupBlocked: false,
        awaitingGroupResolution: false,
        checkoutGroup: 'pod',
        resumeOrderId: null,
        oxygenOrderId: null,
        onReturnToCart: vi.fn(),
        onPayAllOnline: vi.fn(),
      })
    ).toBeNull();
    expect(
      getScopedCheckoutGroupGateFallback({
        scopedGroupBlocked: true,
        awaitingGroupResolution: false,
        checkoutGroup: 'pod',
        resumeOrderId: 'ord-1',
        oxygenOrderId: null,
        onReturnToCart: vi.fn(),
        onPayAllOnline: vi.fn(),
      })
    ).toBeNull();
    const fallback = getScopedCheckoutGroupGateFallback({
      scopedGroupBlocked: true,
      awaitingGroupResolution: true,
      checkoutGroup: 'pod',
      resumeOrderId: null,
      oxygenOrderId: null,
      onReturnToCart: vi.fn(),
      onPayAllOnline: vi.fn(),
    });
    render(<>{fallback}</>);
    expect(
      screen.getByRole('heading', {
        name: /preparing your pay on delivery items/i,
      })
    ).toBeInTheDocument();
  });
});

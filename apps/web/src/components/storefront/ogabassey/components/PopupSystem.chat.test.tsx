import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PopupSystem } from './PopupSystem';
vi.mock('@/hooks/cart', () => ({ useCartSafe: () => ({ isCartOpen: false }) }));
vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: () => ({ merchant: { id: 'store' } }),
}));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it('does not let the newsletter intercept Options inside an already open iframe', () => {
  vi.useFakeTimers();
  const sdk = { isOpen: true };
  vi.stubGlobal('$chatwoot', sdk);
  render(<PopupSystem initialEngaged />);
  act(() => vi.advanceTimersByTime(12000));
  expect(screen.queryByRole('dialog')).toBeNull();
  sdk.isOpen = false;
  act(() => vi.advanceTimersByTime(4000));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});
it('withdraws a racing newsletter overlay when chat opens without recording a dismissal', () => {
  vi.useFakeTimers();
  render(<PopupSystem initialEngaged />);
  act(() => vi.advanceTimersByTime(4000));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  act(() => {
    window.dispatchEvent(new Event('chatwoot:opened'));
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(localStorage.getItem('ogabassey-newsletter-dismissed')).toBeNull();
});

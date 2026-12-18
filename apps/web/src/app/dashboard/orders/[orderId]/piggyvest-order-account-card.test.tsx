import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';

const merchantState = vi.hoisted(() => ({ id: null as string | null }));

vi.mock('@/hooks/merchant/merchant-context', () => ({
  useMerchantSafe: () =>
    merchantState.id ? { merchant: { id: merchantState.id } } : null,
}));
vi.mock('@/lib/csrf', () => ({ buildCsrfHeaders: () => ({}) }));

import { PiggyvestOrderAccountCard } from './piggyvest-order-account-card';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe('PiggyvestOrderAccountCard', () => {
  beforeEach(() => {
    merchantState.id = OGABASSEY_MERCHANT_ID;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows the button for an unpaid Ogabassey order', () => {
    render(<PiggyvestOrderAccountCard orderId="o1" paymentStatus="Unpaid" />);
    expect(
      screen.getByRole('button', { name: 'Get one-time account number' })
    ).toBeTruthy();
  });

  it('renders nothing for another merchant', () => {
    merchantState.id = '11111111-1111-4111-8111-111111111111';
    render(<PiggyvestOrderAccountCard orderId="o1" paymentStatus="Unpaid" />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders nothing for a paid order', () => {
    render(<PiggyvestOrderAccountCard orderId="o1" paymentStatus="Paid" />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('moves from preparing to the account number once polling finds it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-11-28T10:00:00Z'));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ status: 'pending' }, 202))
      .mockResolvedValueOnce(json({ status: 'pending' }))
      .mockResolvedValueOnce(
        json({
          status: 'active',
          account_number: '3000000001',
          bank_name: 'POCKET',
          account_name: 'Acme/Ogabassey',
          expires_at: '2026-11-29T10:00:00Z',
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    render(<PiggyvestOrderAccountCard orderId="o1" paymentStatus="Unpaid" />);
    await user.click(
      screen.getByRole('button', { name: 'Get one-time account number' })
    );
    expect(await screen.findByRole('status')).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(await screen.findByText('3000000001')).toBeTruthy();
    expect(screen.getByText('POCKET')).toBeTruthy();
  });

  it('shows a friendly error when the request is refused', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          json({ error: 'We could not get an account number.', code: 'X' }, 502)
        )
    );
    render(<PiggyvestOrderAccountCard orderId="o1" paymentStatus="Unpaid" />);
    await user.click(
      screen.getByRole('button', { name: 'Get one-time account number' })
    );
    expect((await screen.findByRole('alert')).textContent).toContain(
      'We could not get an account number.'
    );
  });
  it('offers a new account number once the shown one expires', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-11-28T10:00:00Z'));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        json({
          status: 'active',
          account_number: '3000000001',
          bank_name: 'POCKET',
          account_name: 'Acme/Ogabassey',
          expires_at: '2026-11-28T10:00:10Z',
        })
      )
      .mockResolvedValueOnce(
        json({
          status: 'active',
          account_number: '3000000002',
          bank_name: 'POCKET',
          account_name: 'Acme/Ogabassey',
          expires_at: '2026-11-29T10:00:00Z',
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    render(<PiggyvestOrderAccountCard orderId="o1" paymentStatus="Unpaid" />);
    await user.click(
      screen.getByRole('button', { name: 'Get one-time account number' })
    );
    expect(await screen.findByText('3000000001')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });
    expect(screen.queryByText('3000000001', { exact: true })).toBeNull();
    await user.click(
      await screen.findByRole('button', { name: 'Get a new account number' })
    );
    expect(await screen.findByText('3000000002')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shows a received message instead of a new number when the payment already arrived', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json({ status: 'received' }))
    );
    render(<PiggyvestOrderAccountCard orderId="o1" paymentStatus="Unpaid" />);
    await user.click(
      screen.getByRole('button', { name: 'Get one-time account number' })
    );
    expect((await screen.findByRole('status')).textContent).toContain(
      'Payment received'
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
});

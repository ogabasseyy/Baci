import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { RefundAccount } from './refund-account';
vi.mock('@/lib/csrf', () => ({ buildCsrfHeaders: () => ({}) }));
it('requires consent and removes bank details after submitting', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        state: 'available',
        banks: [{ code: '007', name: 'Bank' }],
      })
    )
    .mockResolvedValueOnce(Response.json({ state: 'pending' }));
  vi.stubGlobal('fetch', fetch);
  render(<RefundAccount />);
  fireEvent.click(await screen.findByText('Verify refund account'));
  for (const [label, value] of [
    ['First name', 'Ada'],
    ['Last name', 'Doe'],
    ['Account number', '1234567890'],
    ['BVN', '12345678901'],
  ] as const)
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.change(screen.getByLabelText('Bank'), { target: { value: '007' } });
  const submit = screen.getByRole('button', { name: 'Verify account' });
  expect(submit.hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(submit);
  await waitFor(() =>
    expect(screen.getByText(/Verification pending/)).toBeTruthy()
  );
  expect(screen.queryByLabelText('BVN')).toBeNull();
  vi.unstubAllGlobals();
});
it('requests review of a deposit without accepting an amount or destination', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ state: 'verified', tail: '890' }))
    .mockResolvedValueOnce(
      Response.json({
        items: [
          {
            id: 'deposit',
            amount: 150000,
            state: 'available',
            date: '2026-12-17',
          },
        ],
      })
    )
    .mockResolvedValueOnce(Response.json({ state: 'review' }));
  vi.stubGlobal('fetch', fetch);
  render(<RefundAccount />);
  fireEvent.click(await screen.findByText('Request refund'));
  expect(await screen.findByText(/Under review/)).toBeTruthy();
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
    action: 'request',
    id: 'deposit',
  });
  vi.unstubAllGlobals();
});
it('opts in to encrypted commission payouts using the verified account', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ state: 'verified', tail: '890', payoutReady: false })
    )
    .mockResolvedValueOnce(Response.json({ items: [] }))
    .mockResolvedValueOnce(
      Response.json({ state: 'verified', tail: '890', payoutReady: true })
    );
  vi.stubGlobal('fetch', fetch);
  render(<RefundAccount />);
  fireEvent.change(
    await screen.findByLabelText('Confirm payout account number'),
    { target: { value: '1234567890' } }
  );
  fireEvent.click(screen.getByText('Use for payouts'));
  expect(await screen.findByText(/Ready for commission payouts/)).toBeTruthy();
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
    action: 'payout',
    account: '1234567890',
  });
  vi.unstubAllGlobals();
});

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

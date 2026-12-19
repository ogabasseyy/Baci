import { bankRefundPath } from '@baci/shared/schemas';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BankRefunds } from './bank-refunds';

vi.mock('@/lib/csrf', () => ({
  buildCsrfHeaders: () => ({ 'x-csrf-token': 'fixture' }),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const deposit = {
  id: 'deposit',
  state: 'approved',
  date: '2026-12-17',
  amount: 150000,
};
const account = '1234567890';
const pin = '1234';
function mount(status = 200) {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ items: [deposit] }, { status }));
  vi.stubGlobal('fetch', fetch);
  render(<BankRefunds />);
  return fetch;
}
function enter(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
async function confirm() {
  const button = await screen.findByRole('button', { name: 'Confirm refund' });
  enter('Verified account number', account);
  enter('Wallet PIN', pin);
  fireEvent.click(button);
}
it('does not render refund controls from a failed listing response', async () => {
  await act(async () => {
    mount(503);
  });
  expect(screen.queryByRole('button')).toBeNull();
});
it('requires a ten-digit account and numeric PIN before confirmation', async () => {
  const fetch = mount();
  const button = await screen.findByRole('button', { name: 'Confirm refund' });
  for (const [number, code] of [
    ['123', pin],
    ['123456789x', pin],
    [account, '123'],
    [account, '12x4'],
  ] as const) {
    enter('Verified account number', number);
    enter('Wallet PIN', code);
    expect(button.hasAttribute('disabled')).toBe(true);
    fireEvent.click(button);
  }
  expect(fetch).toHaveBeenCalledTimes(1);
});
it('confirms an approved deposit once and checks processing without resending credentials', async () => {
  const fetch = mount()
    .mockResolvedValueOnce(Response.json({ state: 'processing' }))
    .mockResolvedValueOnce(Response.json({ state: 'paid' }));
  await confirm();
  expect(await screen.findByText(/Processing/)).toBeTruthy();
  expect(screen.queryByLabelText('Wallet PIN')).toBeNull();
  expect(fetch).toHaveBeenNthCalledWith(2, bankRefundPath, {
    method: 'POST',
    headers: { 'x-csrf-token': 'fixture' },
    body: JSON.stringify({ action: 'confirm', id: deposit.id, account, pin }),
  });
  fireEvent.click(screen.getByRole('button', { name: 'Check status' }));
  expect(await screen.findByText('Refund paid')).toBeTruthy();
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
    action: 'check',
    id: deposit.id,
  });
  expect(screen.queryByRole('button')).toBeNull();
});
it.each([
  'blocked',
  'network',
  'invalid',
  'unavailable',
])('clears credentials and reports a %s response', async (mode) => {
  const fetch = mount();
  if (mode === 'network') fetch.mockRejectedValueOnce(new Error('offline'));
  else
    fetch.mockResolvedValueOnce(
      Response.json(
        { state: mode },
        { status: mode === 'unavailable' ? 503 : 200 }
      )
    );
  await confirm();
  expect((await screen.findByRole('alert')).textContent).toMatch(
    mode === 'blocked' ? /Check your account/ : /Unable to confirm/
  );
  for (const label of ['Verified account number', 'Wallet PIN'])
    expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe('');
  expect(
    screen
      .getByRole('button', { name: 'Confirm refund' })
      .hasAttribute('disabled')
  ).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(2);
});

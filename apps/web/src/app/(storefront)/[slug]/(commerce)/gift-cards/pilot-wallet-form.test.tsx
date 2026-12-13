import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { runPilotWalletAction as walletAction } from './pilot-wallet-action';
import { PilotWalletForm } from './pilot-wallet-form';

const runPilotWalletAction = vi.hoisted(() => vi.fn<typeof walletAction>());
vi.mock('./pilot-wallet-action', () => ({ runPilotWalletAction }));

it('requires the US region only after the pilot price is shown', async () => {
  runPilotWalletAction.mockResolvedValue({
    status: 'quote',
    token: 'fixture-token',
    totalKobo: 1673573,
    expiresAt: Date.now() + 55_000,
  });
  render(<PilotWalletForm productId="2844" />);
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Get wallet price' }));
  expect(
    await screen.findByRole('checkbox', { name: /United States/i })
  ).toBeRequired();
  expect(
    screen.getByRole('button', { name: 'Confirm wallet payment' })
  ).toBeInTheDocument();
  expect(runPilotWalletAction).toHaveBeenCalledOnce();
  const submitted = runPilotWalletAction.mock.calls[0]?.[1];
  expect(submitted?.get('intent')).toBe('quote');
});

it('shows confirmation disabled in a signed-in wallet review', async () => {
  runPilotWalletAction.mockResolvedValueOnce({
    status: 'review',
    totalKobo: 1742258,
  });
  render(<PilotWalletForm productId="2844" reviewOnly />);
  fireEvent.click(screen.getByRole('button', { name: 'Get wallet price' }));

  expect(
    await screen.findByRole('button', { name: 'Confirm wallet payment' })
  ).toBeDisabled();
  const submitted = runPilotWalletAction.mock.lastCall?.[1];
  expect(submitted?.get('intent')).toBe('review');
  expect(screen.getByText('₦17,422.58')).toBeInTheDocument();
  expect(
    screen.getByText(/Wallet payment is awaiting approval/)
  ).toBeInTheDocument();
});

import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { FooterAppPayments } from './FooterAppPayments';

it('displays both app downloads alongside payment providers', () => {
  render(<FooterAppPayments />);
  expect(screen.getByRole('heading', { name: 'Download App' })).toBeVisible();
  expect(screen.getByRole('link', { name: /App Store/ })).toBeVisible();
  expect(screen.getByRole('link', { name: /Google Play/ })).toBeVisible();
  expect(screen.getByText('Paystack')).toBeVisible();
  expect(screen.getByText('Flutterwave')).toBeVisible();
});

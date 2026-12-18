import { describe, expect, it } from 'vitest';
import { isWalletPayableImeiProvider } from './imei-wallet-pay-providers';

describe('isWalletPayableImeiProvider', () => {
  it.each([
    'sickw',
    'petrock',
  ])('delivers wallet payments on %s', (provider) => {
    expect(isWalletPayableImeiProvider(provider)).toBe(true);
  });

  it.each([
    'other',
    '',
    'Petrock',
  ])('refuses a provider wallet pay does not deliver: %j', (provider) => {
    expect(isWalletPayableImeiProvider(provider)).toBe(false);
  });
});

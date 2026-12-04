import { expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useSantaSavings } from '@/lib/santa-savings';
import { SantaSavingsWalletEntry } from './SantaSavingsWalletEntry';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/lib/santa-savings', () => ({
  SANTA_DATES: '7–25 December 2026',
  useSantaSavings: jest.fn(),
}));

it.each([
  'disabled',
  'closed',
])('hides a %s campaign for shoppers with no plan', (phase) => {
  jest.mocked(useSantaSavings).mockReturnValue({
    campaign: { data: { phase, plan: null } },
  } as ReturnType<typeof useSantaSavings>);
  render(<SantaSavingsWalletEntry />);
  expect(
    screen.queryByRole('button', { name: 'Santa Savings Challenge' })
  ).toBeNull();
});

it('opens the campaign from Wallet while enrollment is upcoming', () => {
  jest.mocked(useSantaSavings).mockReturnValue({
    campaign: { data: { phase: 'upcoming', plan: null } },
  } as ReturnType<typeof useSantaSavings>);
  render(<SantaSavingsWalletEntry />);
  fireEvent.press(
    screen.getByRole('button', { name: 'Santa Savings Challenge' })
  );
  expect(mockPush).toHaveBeenCalledWith('/wallet/savings/santa');
});

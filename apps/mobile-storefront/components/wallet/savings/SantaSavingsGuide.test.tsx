import { fireEvent, render, screen } from '@testing-library/react-native';
import { SantaSavingsGuide } from './SantaSavingsGuide';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));

it('opens regular wishes directly from Wallet where the floating chat is hidden', () => {
  render(<SantaSavingsGuide color="#222" backgroundColor="#fff" />);
  fireEvent.press(screen.getByRole('link', { name: 'Open Christmas Wishes' }));
  expect(mockPush).toHaveBeenCalledWith('/santa');
});

it('distinguishes the savings letter deadline from the regular wish window', () => {
  render(<SantaSavingsGuide color="#222" backgroundColor="#fff" />);
  expect(screen.getByText(/end of 25 December 2026, Lagos time/)).toBeTruthy();
  expect(screen.getByText(/25 to 31 December, Lagos time/)).toBeTruthy();
  expect(screen.getByText(/₦80,000 unlocks/)).toBeTruthy();
});

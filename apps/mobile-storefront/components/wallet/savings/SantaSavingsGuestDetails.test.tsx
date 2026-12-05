import { fireEvent, render, screen } from '@testing-library/react-native';
import { useUIStore } from '@/stores/ui-store';
import { SantaSavingsGuestDetails } from './SantaSavingsGuestDetails';

beforeEach(() => {
  jest.useFakeTimers();
  useUIStore.setState(useUIStore.getInitialState());
});

afterEach(() => jest.useRealTimers());

it('shows guest campaign details through December 25, Lagos time', () => {
  jest.setSystemTime(new Date('2026-12-25T22:59:59.999Z'));
  render(<SantaSavingsGuestDetails color="#111111" />);

  expect(screen.getByText('7–25 December 2026')).toBeTruthy();
  expect(screen.getByText(/check availability and join/i)).toBeTruthy();
});

it('shows the closed campaign message and still opens an enquiry for a guest', () => {
  jest.setSystemTime(new Date('2026-12-25T23:00:00Z'));
  render(<SantaSavingsGuestDetails color="#111111" />);

  expect(screen.getByText(/challenge has ended/i)).toBeTruthy();
  expect(screen.queryByText(/check availability and join/i)).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Ask a question' }));

  expect(useUIStore.getState()).toMatchObject({
    chatMode: 'savings-question',
    isChatOpen: true,
  });
});

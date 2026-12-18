import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { useUIStore } from '@/stores/ui-store';
import { SantaSavingsGuestDetails } from './SantaSavingsGuestDetails';

jest.mock('@/lib/config', () => ({ CONFIG: { MERCHANT_SLUG: 'ogabassey' } }));

const originalAppState = AppState.currentState;
const addAppStateListener = jest.mocked(AppState.addEventListener);

beforeEach(() => {
  jest.useFakeTimers();
  AppState.currentState = 'active';
  addAppStateListener.mockClear();
  useUIStore.setState(useUIStore.getInitialState());
});

afterEach(() => {
  AppState.currentState = originalAppState;
  jest.useRealTimers();
});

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

it('updates the mounted guest message at midnight in Lagos', () => {
  jest.setSystemTime(new Date('2026-12-25T22:59:59Z'));
  render(<SantaSavingsGuestDetails color="#111111" />);
  expect(screen.getByText(/check availability and join/i)).toBeTruthy();

  act(() => jest.advanceTimersByTime(1_000));

  expect(screen.getByText(/challenge has ended/i)).toBeTruthy();
});

it('shows the closed message when the app resumes after the cutoff', () => {
  jest.setSystemTime(new Date('2026-12-25T22:59:59Z'));
  render(<SantaSavingsGuestDetails color="#111111" />);
  const listener = addAppStateListener.mock.calls.at(-1)?.[1];
  act(() => listener?.('background'));
  jest.setSystemTime(new Date('2026-12-25T23:00:05Z'));
  expect(screen.getByText(/check availability and join/i)).toBeTruthy();

  act(() => listener?.('active'));

  expect(screen.getByText(/challenge has ended/i)).toBeTruthy();
});

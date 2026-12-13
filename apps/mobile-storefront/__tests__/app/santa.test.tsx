import { act, fireEvent, render, screen } from '@testing-library/react-native';
import SantaScreen from '@/app/santa';
import { useUIStore } from '@/stores/ui-store';

jest.mock('expo-router', () => ({
  Redirect: () => null,
  Stack: { Screen: () => null },
}));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('@/components/storefront/StorefrontScreenShell', () => ({
  StorefrontScreenShell: ({ children }: { children: React.ReactNode }) =>
    children,
}));
jest.mock('@/lib/config', () => ({ CONFIG: { MERCHANT_SLUG: 'ogabassey' } }));

beforeEach(() => {
  jest.useFakeTimers();
  useUIStore.setState(useUIStore.getInitialState());
});

afterEach(() => jest.useRealTimers());

it('gives visitors campaign details and an ordinary chat enquiry before wishes open', () => {
  jest.setSystemTime(new Date('2026-12-24T22:59:59Z'));
  useUIStore.getState().dismissChat();
  render(<SantaScreen />);

  expect(
    screen.getByText(/wishes open on 25 December, Lagos time/i)
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: /tell santa your wish/i })
  ).toBeNull();
  fireEvent.press(
    screen.getByRole('button', { name: 'Write a letter to Santa' })
  );
  expect(useUIStore.getState().chatMode).toBe('wish');
  fireEvent.press(screen.getByRole('button', { name: 'Ask a question' }));
  expect(useUIStore.getState()).toMatchObject({
    chatMode: 'assistant',
    isChatDismissed: false,
    isChatOpen: true,
  });
});

it('opens the wish at Lagos midnight and keeps enquiries separate', () => {
  jest.setSystemTime(new Date('2026-12-24T22:59:59Z'));
  render(<SantaScreen />);
  expect(screen.getByRole('header', { name: 'Santa is Coming' })).toBeTruthy();
  act(() => jest.advanceTimersByTime(1_000));

  expect(screen.getByRole('header', { name: 'Christmas Wishes' })).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Tell Santa your wish' }));
  expect(useUIStore.getState().chatMode).toBe('wish');
  fireEvent.press(screen.getByRole('button', { name: 'Ask a question' }));
  expect(useUIStore.getState().chatMode).toBe('assistant');
});

it('keeps campaign enquiries open after the Lagos wish season ends', () => {
  jest.setSystemTime(new Date('2026-12-31T22:59:59Z'));
  render(<SantaScreen />);
  act(() => jest.advanceTimersByTime(1_000));

  expect(screen.getByText('Santa is taking a break.')).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Tell Santa your wish' })
  ).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Ask a question' }));
  expect(useUIStore.getState().chatMode).toBe('assistant');
});

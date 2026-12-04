import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { trackEvent } from '@/services/analytics-core';
import { OxygenResumeBanner } from './OxygenResumeBanner';

const mockPush = jest.fn();
const mockRpc = jest.fn();
let mockUserId = 'owner';
let mockFocused = true;
const originalAppState = AppState.currentState;

jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockPush(...args) },
  useIsFocused: () => mockFocused,
}));
jest.mock('@/services/analytics-core', () => ({ trackEvent: jest.fn() }));
jest.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: { card: '#fff', border: '#ddd', text: '#111', primary: '#be123c' },
  }),
}));
jest.mock('@/lib/oxygen-mobile-profile', () => ({
  getOxygenMobileProfile: () => ({
    merchantId: 'merchant',
    environment: 'production',
  }),
}));
jest.mock('@/stores/auth-store', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) =>
    selector({
      user: { id: mockUserId },
      customer: { id: 'customer', user_id: 'owner', merchant_id: 'merchant' },
    }),
}));
jest.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: (...args: unknown[]) => ({ abortSignal: () => mockRpc(...args) }),
  },
}));

const orderId = '31cd30e7-aa70-46ac-b0f1-f895213691c1';

beforeEach(() => {
  jest.useFakeTimers();
  AppState.currentState = 'active';
  mockUserId = 'owner';
  mockFocused = true;
  mockPush.mockClear();
  mockRpc.mockReset();
  jest.mocked(trackEvent).mockClear();
});
afterEach(() => {
  AppState.currentState = originalAppState;
  jest.useRealTimers();
});

async function readAfterPaint() {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
}

it('defers the lookup and resumes the same order with the bank-link reminder', async () => {
  mockRpc.mockResolvedValue({ data: { orderId, needsBankLink: true } });
  render(<OxygenResumeBanner />);
  expect(mockRpc).not.toHaveBeenCalled();
  await readAfterPaint();
  expect(mockRpc).toHaveBeenCalledWith('oxygen_home_resume', {
    p_merchant_id: 'merchant',
    p_environment: 'production',
  });
  expect(screen.getByText(/check your email/i)).toBeTruthy();
  fireEvent.press(
    screen.getByRole('button', { name: 'Continue Oxygen application' })
  );
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/oxygen-checkout',
    params: { orderId },
  });
});

it('does not show a bank-link reminder without the provider signal', async () => {
  mockRpc.mockResolvedValue({ data: { orderId, needsBankLink: false } });
  render(<OxygenResumeBanner />);
  await readAfterPaint();
  expect(
    screen.getByRole('button', { name: 'Continue Oxygen application' })
  ).toBeTruthy();
  expect(screen.queryByText(/check your email/i)).toBeNull();
});

it('does not link to an ID that the saved checkout cannot open', async () => {
  mockRpc.mockResolvedValue({
    data: {
      orderId: '00000000-0000-0000-0000-000000000123',
      needsBankLink: false,
    },
  });
  render(<OxygenResumeBanner />);
  await readAfterPaint();
  expect(screen.queryByRole('button')).toBeNull();
});

it('hides the previous customer’s application after an account switch', async () => {
  mockRpc.mockResolvedValue({ data: { orderId, needsBankLink: true } });
  const view = render(<OxygenResumeBanner />);
  await readAfterPaint();
  expect(screen.getByRole('button')).toBeTruthy();
  mockUserId = 'someone-else';
  view.rerender(<OxygenResumeBanner />);
  expect(screen.queryByRole('button')).toBeNull();
  await readAfterPaint();
  expect(mockRpc).toHaveBeenCalledTimes(1);
});

it('requires a fresh lookup after signing out and signing back into the same account', async () => {
  mockRpc
    .mockResolvedValueOnce({ data: { orderId, needsBankLink: true } })
    .mockResolvedValueOnce({ data: null });
  const view = render(<OxygenResumeBanner />);
  await readAfterPaint();
  expect(screen.getByRole('button')).toBeTruthy();
  mockUserId = '';
  view.rerender(<OxygenResumeBanner />);
  expect(screen.queryByRole('button')).toBeNull();
  mockUserId = 'owner';
  view.rerender(<OxygenResumeBanner />);
  expect(screen.queryByRole('button')).toBeNull();
  await readAfterPaint();
  expect(mockRpc).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('button')).toBeNull();
});

it('does not offer the last order when Home regains focus before the lookup completes', async () => {
  mockRpc
    .mockResolvedValueOnce({ data: { orderId, needsBankLink: true } })
    .mockResolvedValueOnce({ data: null });
  const view = render(<OxygenResumeBanner />);
  await readAfterPaint();
  expect(screen.getByRole('button')).toBeTruthy();
  mockFocused = false;
  view.rerender(<OxygenResumeBanner />);
  expect(screen.queryByRole('button')).toBeNull();
  mockFocused = true;
  view.rerender(<OxygenResumeBanner />);
  expect(screen.queryByRole('button')).toBeNull();
  await readAfterPaint();
  expect(mockRpc).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('button')).toBeNull();
});

it('clears the displayed order while checking again after foregrounding', async () => {
  mockRpc
    .mockResolvedValueOnce({ data: { orderId, needsBankLink: false } })
    .mockResolvedValueOnce({ data: null });
  const subscribe = jest.mocked(AppState.addEventListener);
  subscribe.mockClear();
  render(<OxygenResumeBanner />);
  await readAfterPaint();
  expect(screen.getByRole('button')).toBeTruthy();
  const onAppStateChange = subscribe.mock.lastCall?.[1];
  if (!onAppStateChange) throw new Error('Missing app state listener');
  act(() => {
    onAppStateChange('background');
    onAppStateChange('active');
  });
  expect(screen.queryByRole('button')).toBeNull();
  await readAfterPaint();
  expect(mockRpc).toHaveBeenCalledTimes(2);
});

it('leaves the home feed alone when there is no application', async () => {
  mockRpc.mockResolvedValue({ data: null });
  render(<OxygenResumeBanner />);
  await readAfterPaint();
  expect(screen.queryByRole('button')).toBeNull();
});

it('recovers a saved order after one transient lookup failure while Home stays open', async () => {
  mockRpc
    .mockResolvedValueOnce({ error: { message: 'Temporary failure' } })
    .mockResolvedValueOnce({ data: { orderId, needsBankLink: false } });
  render(<OxygenResumeBanner />);
  await readAfterPaint();
  expect(screen.queryByRole('button')).toBeNull();
  await readAfterPaint();
  expect(
    screen.getByRole('button', { name: 'Continue Oxygen application' })
  ).toBeTruthy();
  expect(mockRpc).toHaveBeenCalledTimes(2);
  expect(trackEvent).not.toHaveBeenCalled();
});

it('bounds resume lookup retries after repeated transport failures', async () => {
  mockRpc.mockRejectedValue(new Error('Offline'));
  render(<OxygenResumeBanner />);
  await act(async () => jest.advanceTimersByTimeAsync(5000));
  expect(mockRpc).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('button')).toBeNull();
  expect(trackEvent).toHaveBeenCalledTimes(1);
  expect(trackEvent).toHaveBeenCalledWith('oxygen_home_resume_lookup_failed');
});

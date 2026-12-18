import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { HomeSantaBanners } from './HomeSantaBanners';

const mockPush = jest.fn();
let mockMerchant = 'ogabassey';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('@/lib/config', () => ({
  CONFIG: {
    get MERCHANT_SLUG() {
      return mockMerchant;
    },
  },
}));

beforeEach(() => {
  jest.useFakeTimers();
  mockMerchant = 'ogabassey';
  mockPush.mockClear();
});

afterEach(() => jest.useRealTimers());

it('shows three distinct entry points on December 1 in Lagos, before enrollment', () => {
  jest.setSystemTime(new Date('2026-11-30T23:00:00Z'));
  render(<HomeSantaBanners />);

  fireEvent.press(screen.getByRole('button', { name: /Santa is Coming/i }));
  fireEvent.press(
    screen.getByRole('button', { name: /Santa Savings Challenge/i })
  );
  fireEvent.press(
    screen.getByRole('button', { name: /Santa.s SuperQuiz.*free.*18/i })
  );
  expect(mockPush.mock.calls).toEqual([
    ['/santa'],
    ['/wallet/savings/santa'],
    ['/quiz'],
  ]);
  expect(screen.getByText('7–25 December 2026')).toBeTruthy();
});

it('keeps the regular Santa banner after the savings promotion ends', () => {
  jest.setSystemTime(new Date('2026-12-25T23:00:00Z'));
  render(<HomeSantaBanners />);
  expect(
    screen.getByRole('button', {
      name: 'Christmas Wishes, Send your wish to Santa',
    })
  ).toBeTruthy();
  expect(screen.queryByText('Santa Savings Challenge')).toBeNull();
});

it('updates the wish title at midnight in Lagos while Savings stays visible', () => {
  jest.setSystemTime(new Date('2026-12-24T22:59:59Z'));
  render(<HomeSantaBanners />);
  expect(screen.getByText('Santa is Coming')).toBeTruthy();

  act(() => jest.advanceTimersByTime(1_000));

  fireEvent.press(
    screen.getByRole('button', {
      name: 'Christmas Wishes, Send your wish to Santa',
    })
  );
  expect(mockPush).toHaveBeenCalledWith('/santa');
  expect(screen.getByText('Santa Savings Challenge')).toBeTruthy();
});

it('hides holiday banners outside December and for other merchants', () => {
  jest.setSystemTime(new Date('2026-11-30T22:59:59Z'));
  const early = render(<HomeSantaBanners />);
  expect(early.toJSON()).toBeNull();
  early.unmount();

  jest.setSystemTime(new Date('2026-12-05T12:00:00Z'));
  mockMerchant = 'another-store';
  expect(render(<HomeSantaBanners />).toJSON()).toBeNull();
});

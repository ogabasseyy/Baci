import { renderHook } from '@testing-library/react-native';
import { useSantaLetter } from './use-santa-letter';

let mockUser: { id: string } | null;
let mockPhase: 'off' | 'coming' | 'wishes';
let mockSavings: boolean;
const mockPush = jest.fn();
const mockOpen = jest.fn();
const mockClose = jest.fn();
jest.mock('expo-router', () => ({
  router: { push: (route: string) => mockPush(route) },
}));
jest.mock('@/hooks/use-santa-holiday', () => ({
  useSantaHoliday: () => ({
    phase: mockPhase,
    showSavingsBanner: mockSavings,
    seasonYear: new Date().getUTCFullYear(),
  }),
}));
jest.mock('@/stores/auth-store', () => ({
  useAuthStore: (select: (state: { user: typeof mockUser }) => unknown) =>
    select({ user: mockUser }),
}));
jest.mock('@/stores/ui-store', () => ({
  useUIStore: {
    getState: () => ({ openChat: mockOpen, closeChat: mockClose }),
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-13T10:00:00Z'));
  mockUser = null;
  mockPhase = 'coming';
  mockSavings = false;
});
afterEach(() => {
  jest.useRealTimers();
});

it('isolates the guest draft from account changes and the following Christmas', () => {
  const { result, rerender } = renderHook(() => useSantaLetter());
  expect(result.current.letter?.draftKey).toBe('santa.2026.guest');
  for (const id of ['customer-a', 'customer-b']) {
    mockUser = { id };
    rerender({});
    expect(result.current.letter?.draftKey).toBe(`santa.2026.${id}`);
    expect(result.current.sessionKey).toBe(result.current.letter?.draftKey);
  }
  mockUser = null;
  rerender({});
  expect(result.current.sessionKey).toBe('santa.2026.guest');
  mockPhase = 'off';
  jest.setSystemTime(new Date('2027-01-02T10:00:00Z'));
  rerender({});
  expect(result.current.sessionKey).toBe('assistant');
  mockPhase = 'coming';
  jest.setSystemTime(new Date('2027-12-08T10:00:00Z'));
  rerender({});
  expect(result.current.sessionKey).toBe('santa.2027.guest');
});

it('keeps letters independent of Wallet and removes the invitation after the season', () => {
  const { result, rerender } = renderHook(() => useSantaLetter());
  expect(result.current.letter?.canSend).toBe(false);
  expect(result.current.letter?.onSavings).toBeUndefined();
  result.current.letter?.onQuestion();
  expect(mockOpen).toHaveBeenCalledTimes(1);
  expect(mockPush).not.toHaveBeenCalled();
  mockPhase = 'wishes';
  rerender({});
  expect(result.current.letter?.canSend).toBe(true);
  expect(result.current.hint).toContain('Write a letter to Santa');
  mockPhase = 'off';
  rerender({});
  expect(result.current).toMatchObject({
    festive: false,
    letter: undefined,
    hint: null,
    sessionKey: 'assistant',
  });
});

it('opens the challenge only on the shopper’s explicit request', () => {
  mockSavings = true;
  const { result } = renderHook(() => useSantaLetter());
  expect(mockPush).not.toHaveBeenCalled();
  result.current.letter?.onSavings?.();
  expect(mockClose).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith('/wallet/savings/santa');
});

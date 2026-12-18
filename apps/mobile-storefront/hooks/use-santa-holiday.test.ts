import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { useSantaHoliday } from './use-santa-holiday';

jest.mock('@/lib/config', () => ({ CONFIG: { MERCHANT_SLUG: 'ogabassey' } }));

const originalAppState = AppState.currentState;
const addAppStateListener = jest.mocked(AppState.addEventListener);
const remove = jest.fn();

function changeAppState(state: AppStateStatus) {
  const [event, listener] = addAppStateListener.mock.calls.at(-1) ?? [];
  if (event !== 'change' || !listener)
    throw new Error('Missing AppState listener');
  act(() => {
    AppState.currentState = state;
    listener(state);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-24T22:59:59Z'));
  AppState.currentState = 'active';
  remove.mockClear();
  addAppStateListener.mockReset().mockReturnValue({ remove });
});

afterEach(() => {
  AppState.currentState = originalAppState;
  jest.useRealTimers();
});

it('refreshes immediately on foreground after the Lagos wish window opens', () => {
  AppState.currentState = 'background';
  const { result } = renderHook(useSantaHoliday);
  expect(result.current.phase).toBe('coming');
  expect(jest.getTimerCount()).toBe(0);

  jest.setSystemTime(new Date('2026-12-24T23:00:30Z'));
  changeAppState('active');

  expect(result.current.phase).toBe('wishes');
  expect(jest.getTimerCount()).toBe(1);
});

it('refreshes at each Lagos midnight without intermediate minute ticks', () => {
  jest.setSystemTime(new Date('2026-12-24T22:55:30Z'));
  const { result } = renderHook(useSantaHoliday);
  expect(result.current.phase).toBe('coming');

  act(() => jest.advanceTimersToNextTimer());
  expect(new Date().toISOString()).toBe('2026-12-24T23:00:00.000Z');
  expect(result.current).toMatchObject({
    phase: 'wishes',
    savingsChallengeEnded: false,
  });

  act(() => jest.advanceTimersToNextTimer());
  expect(new Date().toISOString()).toBe('2026-12-25T23:00:00.000Z');
  expect(result.current).toMatchObject({
    phase: 'wishes',
    savingsChallengeEnded: true,
  });
});

it.each<[string, 'off' | 'coming', boolean]>([
  ['2026-11-30T22:59:59Z', 'off', false],
  ['2027-12-01T00:00:00Z', 'coming', true],
])('keeps the fixed savings deadline independent of the wish phase at %s', (timestamp, phase, ended) => {
  jest.setSystemTime(new Date(timestamp));
  const { result } = renderHook(useSantaHoliday);

  expect(result.current).toEqual({
    phase,
    seasonYear: new Date(timestamp).getUTCFullYear(),
    showSavingsBanner: false,
    savingsChallengeEnded: ended,
  });
});

it.each([
  'background',
  'inactive',
] as const)('cancels the pending refresh in %s', (state) => {
  const { result } = renderHook(useSantaHoliday);
  expect(jest.getTimerCount()).toBe(1);

  changeAppState(state);
  expect(jest.getTimerCount()).toBe(0);
  act(() => jest.advanceTimersByTime(1_000));
  expect(result.current.phase).toBe('coming');
});

it('removes the AppState subscription and pending refresh on unmount', () => {
  const { unmount } = renderHook(useSantaHoliday);
  expect(addAppStateListener).toHaveBeenCalledWith(
    'change',
    expect.any(Function)
  );
  expect(jest.getTimerCount()).toBe(1);

  unmount();

  expect(remove).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

it('refreshes the draft year when returning in the same phase of another season', () => {
  jest.setSystemTime(new Date('2027-12-03T12:00:00Z'));
  const { result } = renderHook(useSantaHoliday);
  expect(result.current).toMatchObject({ phase: 'coming', seasonYear: 2027 });
  changeAppState('background');
  jest.setSystemTime(new Date('2028-11-30T23:15:00Z'));
  changeAppState('active');
  expect(result.current).toMatchObject({ phase: 'coming', seasonYear: 2028 });
});

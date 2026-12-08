import { jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import type { QuizEvent } from '@/services/quiz-types';
import { useQuizStore } from '@/stores/quiz-store';
import { useQuizLobbyRefresh } from './useQuizLobbyRefresh';

let mockAuthUserId: string | null = 'user-1';
let mockIsFocused = true;

jest.mock('expo-router', () => ({
  useIsFocused: () => mockIsFocused,
}));

jest.mock('@/stores/auth-store', () => {
  const getState = () => ({
    user: mockAuthUserId ? { id: mockAuthUserId } : null,
  });
  const useAuthStore = (
    selector: (state: ReturnType<typeof getState>) => unknown
  ) => selector(getState());
  useAuthStore.getState = getState;
  return { useAuthStore };
});

function makeEvent(id: string, title: string): QuizEvent {
  return {
    contractVersion: 2,
    endsAt: '2026-12-08T13:05:00.000Z',
    id,
    liveWindowSeconds: 300,
    maxAttempts: 5,
    maximumPlaySeconds: 50,
    mode: 'test',
    prizeName: 'Test Prize',
    questionCount: 5,
    resultsPublishedAt: null,
    rulesVersion: 'v2',
    startsAt: '2026-12-08T13:00:00.000Z',
    status: 'active',
    timePerQuestionSeconds: 10,
    timeZone: 'Africa/Lagos',
    title,
  };
}

describe('useQuizLobbyRefresh', () => {
  let appStateListener: ((state: AppStateStatus) => void) | null = null;
  let removeSpy: jest.Mock;
  let addEventListenerSpy: jest.SpiedFunction<typeof AppState.addEventListener>;

  beforeEach(() => {
    useQuizStore.getState().reset();
    mockAuthUserId = 'user-1';
    mockIsFocused = true;
    appStateListener = null;
    removeSpy = jest.fn();
    Object.defineProperty(AppState, 'currentState', {
      configurable: true,
      value: 'active',
    });
    addEventListenerSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateListener = listener as (state: AppStateStatus) => void;
        return { remove: removeSpy } as ReturnType<
          typeof AppState.addEventListener
        >;
      });
  });

  afterEach(() => {
    addEventListenerSpy.mockRestore();
  });

  it('silently refreshes cached ready events on remount and clears a stale error', async () => {
    const oldEvent = makeEvent('evt-old', 'Older Quiz');
    const newEvent = makeEvent('evt-new', 'Edge v2 Test — 2:00 PM');
    useQuizStore.setState({
      error: 'Previous network timeout',
      events: [oldEvent],
      status: 'ready',
    });
    const fetchEvents = jest.fn(async () => [newEvent, oldEvent]);

    renderHook(() =>
      useQuizLobbyRefresh({ authUserId: 'user-1', fetchEvents })
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchEvents).toHaveBeenCalledTimes(1);
    expect(useQuizStore.getState().status).toBe('ready');
    expect(useQuizStore.getState().error).toBeNull();
    expect(useQuizStore.getState().events.map((e) => e.id)).toEqual([
      'evt-new',
      'evt-old',
    ]);
  });

  it('refreshes when screen focus is regained without unmounting (e.g. back from leaderboards)', async () => {
    const initial = makeEvent('evt-1', 'Initial');
    const updated = makeEvent('evt-2', 'New Drop');
    useQuizStore.setState({ events: [initial], status: 'ready' });
    const fetchEvents = jest
      .fn<() => Promise<QuizEvent[]>>()
      .mockResolvedValueOnce([initial])
      .mockResolvedValueOnce([updated, initial]);

    const { rerender } = renderHook(() =>
      useQuizLobbyRefresh({ authUserId: 'user-1', fetchEvents })
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchEvents).toHaveBeenCalledTimes(1);

    mockIsFocused = false;
    rerender({});
    mockIsFocused = true;
    rerender({});
    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchEvents).toHaveBeenCalledTimes(2);
    expect(useQuizStore.getState().events.map((e) => e.id)).toEqual([
      'evt-2',
      'evt-1',
    ]);
  });

  it('drops a slower silent refresh when a newer manual loadEvents runs concurrently', async () => {
    const oldEvent = makeEvent('evt-old', 'Old');
    const staleEvent = makeEvent('evt-stale', 'Stale Silent');
    const freshEvent = makeEvent('evt-fresh', 'Fresh Manual');
    useQuizStore.setState({ events: [oldEvent], status: 'ready' });

    let resolveSilent: ((value: QuizEvent[]) => void) | null = null;
    const silentFetch = jest.fn(
      () =>
        new Promise<QuizEvent[]>((resolve) => {
          resolveSilent = resolve;
        })
    );

    renderHook(() =>
      useQuizLobbyRefresh({ authUserId: 'user-1', fetchEvents: silentFetch })
    );

    await act(async () => {
      await useQuizStore.getState().loadEvents(async () => [freshEvent]);
    });
    expect(useQuizStore.getState().events.map((e) => e.id)).toEqual([
      'evt-fresh',
    ]);

    await act(async () => {
      resolveSilent?.([staleEvent]);
      await Promise.resolve();
    });
    expect(useQuizStore.getState().events.map((e) => e.id)).toEqual([
      'evt-fresh',
    ]);
  });

  it('refreshes when returning from background to active while on the lobby', async () => {
    const initial = makeEvent('evt-1', 'Initial');
    const updated = makeEvent('evt-2', 'Fresh Drop');
    useQuizStore.setState({ events: [initial], status: 'ready' });
    const fetchEvents = jest
      .fn<() => Promise<QuizEvent[]>>()
      .mockResolvedValueOnce([initial])
      .mockResolvedValueOnce([updated, initial]);

    const { unmount } = renderHook(() =>
      useQuizLobbyRefresh({ authUserId: 'user-1', fetchEvents })
    );
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      appStateListener?.('background');
      appStateListener?.('active');
      await Promise.resolve();
    });

    expect(fetchEvents).toHaveBeenCalledTimes(2);
    expect(useQuizStore.getState().events.map((e) => e.id)).toEqual([
      'evt-2',
      'evt-1',
    ]);
    unmount();
    expect(removeSpy).toHaveBeenCalledTimes(1);
  });

  it('discards stale refresh results if the signed-in account changes mid-flight', async () => {
    const oldEvent = makeEvent('evt-old', 'Old');
    const staleEvent = makeEvent('evt-stale', 'Stale');
    useQuizStore.setState({ events: [oldEvent], status: 'ready' });
    let resolveFetch: ((value: QuizEvent[]) => void) | null = null;
    const fetchEvents = jest.fn(
      () =>
        new Promise<QuizEvent[]>((resolve) => {
          resolveFetch = resolve;
        })
    );

    renderHook(() =>
      useQuizLobbyRefresh({ authUserId: 'user-1', fetchEvents })
    );

    mockAuthUserId = 'user-2';
    await act(async () => {
      resolveFetch?.([staleEvent]);
      await Promise.resolve();
    });

    expect(useQuizStore.getState().events.map((e) => e.id)).toEqual([
      'evt-old',
    ]);
  });
});

import { jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import type { QuizEvent } from '@/services/quiz-types';
import { useQuizStore } from '@/stores/quiz-store';
import { useQuizLobbyRefresh } from './useQuizLobbyRefresh';

let mockAuthUserId: string | null = 'user-1';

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

  it('silently refreshes cached ready events on remount so newly scheduled quizzes appear', async () => {
    const oldEvent = makeEvent('evt-old', 'Older Quiz');
    const newEvent = makeEvent('evt-new', 'Edge v2 Test — 2:00 PM');
    useQuizStore.setState({ events: [oldEvent], status: 'ready' });
    const fetchEvents = jest.fn(async () => [newEvent, oldEvent]);

    renderHook(() =>
      useQuizLobbyRefresh({ authUserId: 'user-1', fetchEvents })
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchEvents).toHaveBeenCalledTimes(1);
    expect(useQuizStore.getState().status).toBe('ready');
    expect(useQuizStore.getState().events.map((e) => e.id)).toEqual([
      'evt-new',
      'evt-old',
    ]);
  });

  it('does not fetch when store is idle or in an active question', async () => {
    useQuizStore.setState({ status: 'idle' });
    const fetchEvents = jest.fn(async () => []);

    const { unmount } = renderHook(() =>
      useQuizLobbyRefresh({ authUserId: 'user-1', fetchEvents })
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchEvents).not.toHaveBeenCalled();
    unmount();

    useQuizStore.setState({ status: 'question' });
    renderHook(() =>
      useQuizLobbyRefresh({ authUserId: 'user-1', fetchEvents })
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchEvents).not.toHaveBeenCalled();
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
    expect(fetchEvents).toHaveBeenCalledTimes(1);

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

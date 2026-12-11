import { jest } from '@jest/globals';
import { renderHook, waitFor } from '@testing-library/react-native';
import { useIsFocused } from 'expo-router';
import { fetchQuizEvents } from '@/services/quiz';
import type { QuizEvent } from '@/services/quiz-types';
import { useQuizStore } from '@/stores/quiz-store';
import { useQuizLobbyEvents } from './useQuizLobbyEvents';

jest.mock('@/services/quiz', () => ({ fetchQuizEvents: jest.fn() }));

jest.mock('@/stores/auth-store', () => ({
  useAuthStore: { getState: () => ({ user: { id: 'shopper' } }) },
}));

const originalEvent: QuizEvent = {
  id: 'original',
  title: 'First Quiz',
  status: 'active',
  prizeName: 'Airtime',
  startsAt: null,
  endsAt: null,
  questionCount: 5,
};
const target = { ...originalEvent, id: 'target', title: 'New Quiz' };
const mockFetch = jest.mocked(fetchQuizEvents);
const mockFocused = jest.mocked(useIsFocused);

describe('useQuizLobbyEvents', () => {
  beforeEach(() => {
    useQuizStore.getState().reset();
    mockFocused.mockReturnValue(false);
    mockFetch
      .mockReset()
      .mockImplementation(async (options) =>
        options?.focusedEventId === target.id ? [target] : [originalEvent]
      );
  });

  afterEach(() => {
    mockFocused.mockReturnValue(false);
  });

  it('refetches once for a newly targeted event in an already loaded lobby', async () => {
    const { rerender } = renderHook(
      ({ focusedEventId }: { focusedEventId?: string }) =>
        useQuizLobbyEvents('shopper', focusedEventId),
      { initialProps: {} }
    );
    await waitFor(() =>
      expect(useQuizStore.getState().events).toEqual([originalEvent])
    );

    rerender({ focusedEventId: target.id });

    await waitFor(() =>
      expect(useQuizStore.getState().events).toEqual([target])
    );
    expect(mockFetch).toHaveBeenLastCalledWith({ focusedEventId: target.id });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('keeps the target when the lobby regains focus', async () => {
    const { rerender } = renderHook(() =>
      useQuizLobbyEvents('shopper', target.id)
    );
    await waitFor(() =>
      expect(useQuizStore.getState().events).toEqual([target])
    );

    mockFocused.mockReturnValue(true);
    rerender(undefined);

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(mockFetch).toHaveBeenLastCalledWith({ focusedEventId: target.id });
    expect(useQuizStore.getState().events).toEqual([target]);
  });

  it('does not fetch a signed-out lobby', async () => {
    renderHook(() => useQuizLobbyEvents(null, target.id));
    await waitFor(() => expect(useQuizStore.getState().status).toBe('ready'));
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

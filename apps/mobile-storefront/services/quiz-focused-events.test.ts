import { afterAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  mockAuthState,
  mockFetch,
  mockFetchEdgeEvents,
  mockResolveTicket,
  quizService,
  resetQuizServiceMocks,
  restoreQuizServiceGlobals,
} from './quiz.test-support';

const { fetchQuizEvents } = quizService;

describe('quiz events targeted by push', () => {
  afterAll(restoreQuizServiceGlobals);
  beforeEach(resetQuizServiceMocks);

  it.each([
    'scheduled',
    'missing',
  ] as const)('reads the origin when a notification event is %s in Edge', async (state) => {
    mockAuthState.mockReturnValue({ user: { id: 'owner' } });
    mockResolveTicket.mockResolvedValueOnce('bqt1.owner.sig');
    const event = {
      endsAt: '2026-12-11T18:10:00.000Z',
      id: 'target',
      prizeName: 'Airtime',
      questionCount: 5,
      startsAt: '2026-12-11T18:00:00.000Z',
      status: 'open' as const,
      title: 'Super Quiz',
    };
    mockFetchEdgeEvents.mockResolvedValueOnce([
      state === 'scheduled'
        ? { ...event, status: 'scheduled' }
        : { ...event, id: 'other' },
    ]);
    mockFetch.mockResolvedValueOnce(
      Response.json({ entryMode: 'free-v1', events: [event] })
    );

    await expect(
      fetchQuizEvents({ focusedEventId: event.id })
    ).resolves.toEqual([
      expect.objectContaining({ id: event.id, status: 'open' }),
    ]);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    mockFetch.mockClear();
    mockResolveTicket.mockResolvedValueOnce('bqt1.owner.sig');
    const activeEvent = { ...event, status: 'active' as const };
    mockFetchEdgeEvents.mockResolvedValueOnce([activeEvent]);
    await expect(
      fetchQuizEvents({ focusedEventId: event.id })
    ).resolves.toEqual([activeEvent]);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

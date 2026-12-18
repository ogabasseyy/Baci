import { afterEach, beforeEach, jest } from '@jest/globals';
import type { FetchImplementation } from '@/types/fetch';

const mockFetch = jest.fn<FetchImplementation>();
jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn(async () => ({
        data: { session: { access_token: 'token', user: { id: 'user-1' } } },
      })),
      getUser: jest.fn(async () => ({ data: { user: { id: 'user-1' } } })),
    },
  },
}));

const { fetchQuizLiveLeaderboard } =
  require('./quiz-live-leaderboard') as typeof import('./quiz-live-leaderboard');
const originalFetch = global.fetch;

beforeEach(() => {
  // Expo can initialize global fetch while importing the service.
  mockFetch.mockReset();
  global.fetch = mockFetch;
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe('fetchQuizLiveLeaderboard', () => {
  it('parses the live standings response', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          currentPlayer: null,
          entries: [],
          participantCount: 2,
          status: 'live',
        }),
        { status: 200 }
      )
    );

    await expect(
      fetchQuizLiveLeaderboard({ eventId: 'event-1', expectedUserId: 'user-1' })
    ).resolves.toMatchObject({ status: 'live', participantCount: 2 });
  });
});

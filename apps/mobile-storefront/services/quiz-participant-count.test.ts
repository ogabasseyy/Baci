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

const { fetchQuizParticipantCount } =
  require('./quiz-participant-count') as typeof import('./quiz-participant-count');
const originalFetch = global.fetch;

beforeEach(() => {
  // Expo can initialize global fetch while importing the service.
  mockFetch.mockReset();
  global.fetch = mockFetch;
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe('fetchQuizParticipantCount', () => {
  it('returns the validated participant count', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ participantCount: 12 }), { status: 200 })
    );

    await expect(
      fetchQuizParticipantCount({
        eventId: 'event-1',
        expectedUserId: 'user-1',
      })
    ).resolves.toBe(12);
  });
});

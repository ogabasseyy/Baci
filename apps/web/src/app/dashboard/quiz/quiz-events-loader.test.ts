import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockQuery = {
  eq: vi.fn(() => mockQuery),
  limit: vi.fn(),
  order: vi.fn(() => mockQuery),
  select: vi.fn(() => mockQuery),
};
const mockSupabase = {
  from: vi.fn(() => mockQuery),
};

vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({ get: vi.fn() }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() => mockSupabase),
}));

const { loadRecentQuizEvents, QUIZ_DASHBOARD_EVENT_PROJECTION } = await import(
  './quiz-events-loader'
);

describe('loadRecentQuizEvents', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads and normalizes merchant quiz events with an explicit projection', async () => {
    mockQuery.limit.mockResolvedValueOnce({
      data: [
        {
          backend_mode: 'edge_rooms',
          ends_at: '2026-12-08T12:25:00.000Z',
          id: 'event-1',
          mode: 'test',
          question_count: 5,
          starts_at: '2026-12-08T12:20:00.000Z',
          status: 'scheduled',
          time_per_question_seconds: 10,
          time_zone: 'Africa/Lagos',
          title: 'Edge v2 Test — 1:20 PM',
          updated_at: '2026-12-08T11:56:00.000Z',
        },
        {
          // Malformed row should be filtered out safely.
          id: '',
          status: 'draft',
        },
      ],
      error: null,
    });

    const events = await loadRecentQuizEvents('merchant-1');

    expect(mockSupabase.from).toHaveBeenCalledWith('quiz_events');
    expect(mockQuery.select).toHaveBeenCalledWith(
      QUIZ_DASHBOARD_EVENT_PROJECTION
    );
    expect(mockQuery.eq).toHaveBeenCalledWith('merchant_id', 'merchant-1');
    expect(events).toEqual([
      {
        backendMode: 'edge_rooms',
        endsAt: '2026-12-08T12:25:00.000Z',
        id: 'event-1',
        mode: 'test',
        questionCount: 5,
        startsAt: '2026-12-08T12:20:00.000Z',
        status: 'scheduled',
        timePerQuestionSeconds: 10,
        timeZone: 'Africa/Lagos',
        title: 'Edge v2 Test — 1:20 PM',
        updatedAt: '2026-12-08T11:56:00.000Z',
      },
    ]);
  });

  it('returns an empty list when the query fails', async () => {
    mockQuery.limit.mockResolvedValueOnce({
      data: null,
      error: { message: 'db error' },
    });

    await expect(loadRecentQuizEvents('merchant-1')).resolves.toEqual([]);
  });
});

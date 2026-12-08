import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockQuery = {
  eq: vi.fn(() => mockQuery),
  in: vi.fn(() => mockQuery),
  limit: vi.fn(),
  or: vi.fn(() => mockQuery),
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

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn() },
}));

const { loadRecentQuizEvents, QUIZ_DASHBOARD_EVENT_PROJECTION } = await import(
  './quiz-events-loader'
);

describe('loadRecentQuizEvents', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads non-elapsed active/upcoming and recent history using ACL-granted columns', async () => {
    mockQuery.limit
      .mockResolvedValueOnce({
        data: [
          {
            backend_mode: 'edge_rooms',
            ends_at: '2026-12-08T12:25:00.000Z',
            id: 'event-1',
            settings: { quiz_mode: 'test', time_limit_seconds: 10 },
            starts_at: '2026-12-08T12:20:00.000Z',
            status: 'scheduled',
            title: 'Edge v2 Test — 1:20 PM',
            updated_at: '2026-12-08T11:56:00.000Z',
          },
          {
            id: '',
            status: 'draft',
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [
          {
            backend_mode: 'postgres',
            ends_at: '2026-12-07T12:25:00.000Z',
            id: 'event-2',
            settings: { quiz_mode: 'live', time_limit_seconds: 15 },
            starts_at: '2026-12-07T12:20:00.000Z',
            status: 'completed',
            title: 'Weekend Quiz',
            updated_at: '2026-12-07T12:30:00.000Z',
          },
        ],
        error: null,
      });

    const result = await loadRecentQuizEvents('merchant-1');

    expect(mockSupabase.from).toHaveBeenCalledWith('quiz_events');
    expect(mockQuery.select).toHaveBeenCalledWith(
      QUIZ_DASHBOARD_EVENT_PROJECTION
    );
    expect(mockQuery.eq).toHaveBeenCalledWith('merchant_id', 'merchant-1');
    expect(mockQuery.in).toHaveBeenCalledWith('status', [
      'active',
      'scheduled',
    ]);
    expect(mockQuery.or).toHaveBeenCalledWith(
      expect.stringMatching(/^ends_at\.is\.null,ends_at\.gt\./)
    );
    expect(result.error).toBeNull();
    expect(result.events).toHaveLength(2);
    expect(result.events[0]).toMatchObject({
      backendMode: 'edge_rooms',
      id: 'event-1',
      mode: 'test',
      timePerQuestionSeconds: 10,
    });
    expect(result.events[1]).toMatchObject({
      backendMode: 'postgres',
      id: 'event-2',
      mode: 'live',
      timePerQuestionSeconds: 15,
    });
  });

  it('surfaces a load error instead of silently returning an empty list', async () => {
    mockQuery.limit
      .mockResolvedValueOnce({
        data: null,
        error: { message: 'db error' },
      })
      .mockResolvedValueOnce({
        data: [],
        error: null,
      });

    await expect(loadRecentQuizEvents('merchant-1')).resolves.toEqual({
      error: 'Failed to load recent quiz events',
      events: [],
    });
  });
});

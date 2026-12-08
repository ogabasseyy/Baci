import { describe, expect, it } from 'vitest';
import { normalizeQuizDashboardEvent } from './quiz-dashboard-event';

describe('normalizeQuizDashboardEvent', () => {
  it('normalizes a valid quiz_events row with defaults', () => {
    expect(
      normalizeQuizDashboardEvent({
        backend_mode: 'edge_rooms',
        ends_at: '2026-12-08T13:05:00.000Z',
        id: 'evt-1',
        mode: 'live',
        question_count: 5,
        starts_at: '2026-12-08T13:00:00.000Z',
        status: 'scheduled',
        time_per_question_seconds: 10,
        time_zone: 'Africa/Lagos',
        title: 'Flagship Quiz',
        updated_at: '2026-12-08T12:00:00.000Z',
      })
    ).toEqual({
      backendMode: 'edge_rooms',
      endsAt: '2026-12-08T13:05:00.000Z',
      id: 'evt-1',
      mode: 'live',
      questionCount: 5,
      startsAt: '2026-12-08T13:00:00.000Z',
      status: 'scheduled',
      timePerQuestionSeconds: 10,
      timeZone: 'Africa/Lagos',
      title: 'Flagship Quiz',
      updatedAt: '2026-12-08T12:00:00.000Z',
    });
  });

  it('defaults unknown mode/backend_mode safely and rejects malformed rows', () => {
    expect(
      normalizeQuizDashboardEvent({
        id: 'evt-2',
        status: 'draft',
        title: 'Draft Quiz',
      })
    ).toMatchObject({
      backendMode: 'postgres',
      id: 'evt-2',
      mode: 'test',
    });

    expect(normalizeQuizDashboardEvent({ id: '', status: 'draft' })).toBeNull();
    expect(normalizeQuizDashboardEvent(null)).toBeNull();
  });
});

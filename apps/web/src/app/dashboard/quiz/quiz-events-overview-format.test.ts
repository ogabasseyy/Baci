import { describe, expect, it } from 'vitest';
import type { QuizDashboardEvent } from '@/schemas/quiz-dashboard-event';
import {
  deriveEffectiveStatus,
  formatEventInstant,
  formatRelativeCountdown,
  statusLabel,
  statusPillClasses,
} from './quiz-events-overview-format';

const baseEvent: QuizDashboardEvent = {
  backendMode: 'edge_rooms',
  endsAt: '2026-12-08T13:05:00.000Z',
  id: 'evt-1',
  mode: 'test',
  questionCount: 5,
  startsAt: '2026-12-08T13:00:00.000Z',
  status: 'scheduled',
  timePerQuestionSeconds: 10,
  timeZone: 'Africa/Lagos',
  title: 'Test Quiz',
  updatedAt: '2026-12-08T12:50:00.000Z',
};

describe('quiz-events-overview-format', () => {
  it('derives scheduled -> active -> completed transitions from nowMs', () => {
    expect(
      deriveEffectiveStatus(baseEvent, Date.parse('2026-12-08T12:55:00.000Z'))
    ).toBe('scheduled');
    expect(
      deriveEffectiveStatus(baseEvent, Date.parse('2026-12-08T13:02:00.000Z'))
    ).toBe('active');
    expect(
      deriveEffectiveStatus(baseEvent, Date.parse('2026-12-08T13:06:00.000Z'))
    ).toBe('completed');
  });

  it('formats countdowns for hours, minutes, seconds, and returns null when elapsed', () => {
    const now = Date.parse('2026-12-08T12:00:00.000Z');
    expect(
      formatRelativeCountdown('2026-12-08T13:15:00.000Z', 'Starts in', now)
    ).toBe('Starts in 1h 15m');
    expect(
      formatRelativeCountdown('2026-12-08T12:05:00.000Z', 'Starts in', now)
    ).toBe('Starts in 5m');
    expect(
      formatRelativeCountdown('2026-12-08T12:00:45.000Z', 'Ends in', now)
    ).toBe('Ends in 45s');
    expect(
      formatRelativeCountdown('2026-12-08T11:59:00.000Z', 'Ends in', now)
    ).toBeNull();
  });

  it('falls back safely on invalid timezones and missing dates', () => {
    expect(formatEventInstant(null, 'Africa/Lagos')).toBe('Not set');
    expect(formatEventInstant('not-a-date', 'Africa/Lagos')).toBe('not-a-date');
    expect(
      formatEventInstant('2026-12-08T13:00:00.000Z', 'Invalid/Timezone')
    ).toBeTruthy();
  });

  it('returns labels and pill classes for known and fallback statuses', () => {
    expect(statusLabel('active')).toBe('Live now');
    expect(statusLabel('scheduled')).toBe('Scheduled');
    expect(statusLabel('completed')).toBe('Completed');
    expect(statusLabel('cancelled')).toBe('Cancelled');
    expect(statusLabel('draft')).toBe('Draft');
    expect(statusLabel('custom')).toBe('custom');
    expect(statusPillClasses('active')).toContain('emerald');
    expect(statusPillClasses('scheduled')).toContain('amber');
    expect(statusPillClasses('cancelled')).toContain('destructive');
  });
});

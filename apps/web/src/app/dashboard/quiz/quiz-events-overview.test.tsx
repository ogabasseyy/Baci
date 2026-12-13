import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QuizDashboardEvent } from '@/schemas/quiz-dashboard-event';
import { QuizEventsOverview } from './quiz-events-overview';

const futureStart = new Date(Date.now() + 20 * 60_000).toISOString();
const futureEnd = new Date(Date.now() + 25 * 60_000).toISOString();

const scheduledEvent: QuizDashboardEvent = {
  backendMode: 'edge_rooms',
  endsAt: futureEnd,
  id: 'evt-1',
  mode: 'test',
  questionCount: 5,
  startsAt: futureStart,
  status: 'scheduled',
  timePerQuestionSeconds: 10,
  timeZone: 'Africa/Lagos',
  title: 'Edge v2 Test — 1:20 PM',
  updatedAt: new Date().toISOString(),
};

const completedEvent: QuizDashboardEvent = {
  backendMode: 'postgres',
  endsAt: '2026-12-07T12:25:00.000Z',
  id: 'evt-2',
  mode: 'live',
  questionCount: 10,
  startsAt: '2026-12-07T12:20:00.000Z',
  status: 'completed',
  timePerQuestionSeconds: 15,
  timeZone: 'Invalid/Zone',
  title: 'Weekend Flagship Quiz',
  updatedAt: '2026-12-07T12:30:00.000Z',
};

describe('QuizEventsOverview', () => {
  it('renders nothing when there are no events and no error', () => {
    const { container } = render(<QuizEventsOverview events={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders an alert banner when loading events fails', () => {
    render(
      <QuizEventsOverview
        error="Failed to load recent quiz events"
        events={[]}
      />
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Failed to load recent quiz events'
    );
  });

  it('renders active/upcoming cards, falls back on invalid timezones, and toggles recent history', async () => {
    const user = userEvent.setup();
    render(<QuizEventsOverview events={[scheduledEvent, completedEvent]} />);

    expect(screen.getByText('Edge v2 Test — 1:20 PM')).toBeInTheDocument();
    expect(screen.getByText('Scheduled')).toBeInTheDocument();
    expect(screen.getByText('Test mode')).toBeInTheDocument();
    expect(screen.getByText('Edge Rooms')).toBeInTheDocument();
    expect(screen.queryByText('Weekend Flagship Quiz')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /recent quizzes/i }));
    expect(screen.getByText('Weekend Flagship Quiz')).toBeInTheDocument();
    expect(screen.getByText('Completed')).toBeInTheDocument();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('refreshes nowMs immediately when a new event arrives after an idle period', () => {
    vi.useFakeTimers();
    const startMs = Date.parse('2026-12-08T12:00:00.000Z');
    vi.setSystemTime(startMs);

    const { rerender } = render(<QuizEventsOverview events={[]} />);

    // Advance 10 idle minutes before launching a 1-minute immediate quiz.
    vi.setSystemTime(startMs + 10 * 60_000);
    rerender(
      <QuizEventsOverview
        events={[
          {
            ...scheduledEvent,
            endsAt: new Date(startMs + 11 * 60_000).toISOString(),
            id: 'evt-after-idle',
            startsAt: new Date(startMs + 10 * 60_000).toISOString(),
            status: 'active',
            title: 'Fresh Immediate Quiz',
          },
        ]}
      />
    );

    expect(screen.getByText('Ends in 1m')).toBeInTheDocument();
  });

  it('transitions an expired scheduled event into recent history instead of staying Live/Scheduled', async () => {
    const user = userEvent.setup();
    const expiredEvent: QuizDashboardEvent = {
      ...scheduledEvent,
      endsAt: '2020-01-01T12:05:00.000Z',
      id: 'evt-expired',
      startsAt: '2020-01-01T12:00:00.000Z',
      title: 'Expired Quiz',
    };
    render(<QuizEventsOverview events={[expiredEvent]} />);

    expect(screen.queryByText('Scheduled')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /recent quizzes/i }));
    expect(screen.getByText('Expired Quiz')).toBeInTheDocument();
    expect(screen.getByText('Completed')).toBeInTheDocument();
  });
});

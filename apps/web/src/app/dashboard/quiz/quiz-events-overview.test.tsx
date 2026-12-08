import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { QuizDashboardEvent } from '@/schemas/quiz-dashboard-event';
import { QuizEventsOverview } from './quiz-events-overview';

const scheduledEvent: QuizDashboardEvent = {
  backendMode: 'edge_rooms',
  endsAt: '2026-12-08T12:25:00.000Z',
  id: 'evt-1',
  mode: 'test',
  questionCount: 5,
  startsAt: '2026-12-08T12:20:00.000Z',
  status: 'scheduled',
  timePerQuestionSeconds: 10,
  timeZone: 'Africa/Lagos',
  title: 'Edge v2 Test — 1:20 PM',
  updatedAt: '2026-12-08T11:56:00.000Z',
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
  timeZone: 'Africa/Lagos',
  title: 'Weekend Flagship Quiz',
  updatedAt: '2026-12-07T12:30:00.000Z',
};

describe('QuizEventsOverview', () => {
  it('renders nothing when there are no events', () => {
    const { container } = render(<QuizEventsOverview events={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders active/upcoming cards and toggles recent quiz history', async () => {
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
});

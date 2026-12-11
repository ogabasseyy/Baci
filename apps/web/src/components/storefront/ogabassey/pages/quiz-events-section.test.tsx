import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { QuizEventResponse } from '@/schemas/quiz';
import { QuizEventsSection } from './quiz-events-section';

const openEvent: QuizEventResponse = {
  id: 'ev-1',
  title: 'Weekend Tech Quiz',
  prizeName: 'AirPods Pro',
  status: 'open',
  questionCount: 5,
  startsAt: '2026-01-01T00:00:00Z',
  endsAt: '2026-01-05T00:00:00Z',
} as QuizEventResponse;

describe('QuizEventsSection', () => {
  it('renders empty state when there are no events', () => {
    render(
      <QuizEventsSection events={[]} isStarting={false} onStart={vi.fn()} />
    );
    expect(screen.getByText('No quiz events available.')).toBeInTheDocument();
  });

  it('renders event cards and invokes onStart for open events', () => {
    const onStart = vi.fn();
    render(
      <QuizEventsSection
        events={[openEvent]}
        isStarting={false}
        onStart={onStart}
      />
    );

    const button = screen.getByRole('button', {
      name: /Weekend Tech Quiz/i,
    });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(onStart).toHaveBeenCalledWith(openEvent);
  });

  it('disables starting while a quiz is already starting', () => {
    render(
      <QuizEventsSection
        events={[openEvent]}
        isStarting={true}
        onStart={vi.fn()}
      />
    );

    expect(
      screen.getByRole('button', { name: /Weekend Tech Quiz/i })
    ).toBeDisabled();
  });
});

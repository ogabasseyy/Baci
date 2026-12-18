import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  QUIZ_RETRY_MAX_ATTEMPTS,
  QUIZ_RETRY_MIN_ATTEMPTS,
} from './quiz-launch-retry-constants';
import { QuizLaunchRetrySection } from './quiz-launch-retry-section';

describe('QuizLaunchRetrySection', () => {
  it('shows the single-attempt notice in live mode without a toggle', () => {
    render(
      <QuizLaunchRetrySection
        allowRetries={false}
        mode="live"
        onAllowRetriesChange={vi.fn()}
        onRetryMaxAttemptsChange={vi.fn()}
        retryMaxAttempts="10"
      />
    );

    expect(
      screen.getByText(
        /retries disabled: live prize quizzes allow 1 attempt per player/i
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('shows the retries-off notice and toggles retries in test mode', async () => {
    const onAllowRetriesChange = vi.fn();
    const user = userEvent.setup();
    render(
      <QuizLaunchRetrySection
        allowRetries={false}
        mode="test"
        onAllowRetriesChange={onAllowRetriesChange}
        onRetryMaxAttemptsChange={vi.fn()}
        retryMaxAttempts="10"
      />
    );

    expect(
      screen.getByText(/retries off: each player gets 1 attempt/i)
    ).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /allow retries/i }));
    expect(onAllowRetriesChange).toHaveBeenCalledWith(true);
  });

  it('renders the max attempts input when retries are enabled and reports changes', async () => {
    const onRetryMaxAttemptsChange = vi.fn();
    const user = userEvent.setup();
    render(
      <QuizLaunchRetrySection
        allowRetries={true}
        mode="test"
        onAllowRetriesChange={vi.fn()}
        onRetryMaxAttemptsChange={onRetryMaxAttemptsChange}
        retryMaxAttempts="10"
      />
    );

    const input = screen.getByLabelText(
      new RegExp(
        `max attempts per player \\(${QUIZ_RETRY_MIN_ATTEMPTS}–${QUIZ_RETRY_MAX_ATTEMPTS}\\)`,
        'i'
      )
    );
    expect(input).toHaveAttribute('aria-invalid', 'false');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.type(input, '5');
    expect(onRetryMaxAttemptsChange).toHaveBeenCalledWith('105');
  });

  it('shows a validation alert when the retry count is empty or out of bounds', () => {
    const { rerender } = render(
      <QuizLaunchRetrySection
        allowRetries={true}
        mode="test"
        onAllowRetriesChange={vi.fn()}
        onRetryMaxAttemptsChange={vi.fn()}
        retryMaxAttempts=""
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      `Enter a whole number between ${QUIZ_RETRY_MIN_ATTEMPTS} and ${QUIZ_RETRY_MAX_ATTEMPTS}.`
    );
    expect(screen.getByLabelText(/max attempts per player/i)).toHaveAttribute(
      'aria-invalid',
      'true'
    );

    rerender(
      <QuizLaunchRetrySection
        allowRetries={true}
        mode="test"
        onAllowRetriesChange={vi.fn()}
        onRetryMaxAttemptsChange={vi.fn()}
        retryMaxAttempts={String(QUIZ_RETRY_MAX_ATTEMPTS + 1)}
      />
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});

import { expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useQuizRewardedBreakdown } from '@/hooks/use-quiz-rewarded-breakdown';
import { QuizRewardedBreakdown } from './QuizRewardedBreakdown';
import type { createQuizStyles } from './QuizScreen.styles';

jest.mock('@/hooks/use-quiz-rewarded-breakdown');
const watchAd = jest.fn();
const loadBreakdown = jest.fn<() => Promise<void>>();
const props = {
  attemptId: 'attempt',
  eventId: 'event',
  expectedUserId: 'user',
  styles: {} as ReturnType<typeof createQuizStyles>,
};
const locked = {
  adFailed: false,
  available: true,
  breakdown: null,
  canWatchAd: false,
  earned: false,
  fetchStatus: 'idle' as const,
  isWatching: false,
  loadBreakdown,
  watchAd,
};

it('hides unavailable offers, and keeps answers hidden until earned', () => {
  const hook = jest.mocked(useQuizRewardedBreakdown);
  hook.mockReturnValue({ ...locked, available: false });
  const { rerender } = render(<QuizRewardedBreakdown {...props} />);
  expect(screen.queryByText('Answer Breakdown')).toBeNull();

  hook.mockReturnValue(locked);
  rerender(<QuizRewardedBreakdown {...props} />);
  expect(screen.queryByText(/watch a short ad/i)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Watch ad' })).toBeNull();
  fireEvent.press(
    screen.getByRole('button', { name: 'Unlock Answer Breakdown' })
  );
  expect(loadBreakdown).toHaveBeenCalledTimes(1);

  hook.mockReturnValue({ ...locked, canWatchAd: true, adFailed: true });
  rerender(<QuizRewardedBreakdown {...props} />);
  expect(screen.getByText(/ad could not play/i)).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Watch ad' }));
  expect(watchAd).toHaveBeenCalledTimes(1);

  hook.mockReturnValue({
    ...locked,
    earned: true,
    breakdown: [
      {
        questionText: 'What is 4 + 4?',
        selectedOptionLabel: null,
        correctOptionLabel: '8',
        isCorrect: false,
      },
    ],
  });
  rerender(<QuizRewardedBreakdown {...props} />);
  expect(screen.getByText('What is 4 + 4?')).toBeTruthy();
  expect(screen.getByText('Your answer: No answer')).toBeTruthy();
  expect(screen.getByText('Correct answer: 8')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Watch ad' })).toBeNull();
});

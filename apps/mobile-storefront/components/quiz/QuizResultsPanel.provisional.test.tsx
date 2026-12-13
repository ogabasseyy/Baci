import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Text } from 'react-native';
import { QuizResultsPanel } from './QuizResultsPanel';
import { QuizRewardedBreakdown } from './QuizRewardedBreakdown';
import { createQuizStyles } from './QuizScreen.styles';
import { useQuizResultsLeaderboard } from './use-quiz-results-leaderboard';

jest.mock('./use-quiz-results-leaderboard', () => ({
  useQuizResultsLeaderboard: jest.fn(),
}));
jest.mock('./QuizRewardedBreakdown', () => ({
  QuizRewardedBreakdown: jest.fn(() => null),
}));
jest.mock('./QuizPrizeClaimPanel', () => ({ QuizPrizeClaimPanel: () => null }));
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useRouter: () => ({ push: jest.fn() }),
}));

const colors = {
  background: '#000',
  border: '#222',
  card: '#111',
  error: '#f00',
  muted: '#555',
  primary: '#f90',
  primaryLowOpacity: '#321',
  primaryForeground: '#000',
  success: '#0f8',
  text: '#fff',
  textSecondary: '#aaa',
  warning: '#fb0',
};
const currentPlayer = {
  displayName: 'Me',
  isCurrentCustomer: true,
  rank: 2,
  score: 4,
  status: 'submitted',
  submittedAt: null,
  totalTimeSeconds: 10,
};
const pending = {
  attemptId: 'attempt-1',
  availability: 'pending' as const,
  availableAt: null,
};
const props = {
  eventId: 'event-1',
  expectedUserId: 'user-1',
  legacyResult: null,
  lifecycle: 'pending_results' as const,
  styles: createQuizStyles(colors),
  v2Result: pending,
};

describe('provisional quiz score', () => {
  beforeEach(() => {
    jest.mocked(QuizRewardedBreakdown).mockClear();
    jest.mocked(useQuizResultsLeaderboard).mockReturnValue({
      leaderboard: {
        currentPlayer,
        entries: [{ ...currentPlayer, displayName: 'Other', rank: 1 }],
        participantCount: 2,
        status: 'live',
      },
      leaderboardError: false,
      liveBoardHidden: false,
      participantCount: 2,
      isSelfSyncing: false,
    });
  });
  it('omits duplicate provisional best score text above live standings', () => {
    render(<QuizResultsPanel {...props} />);
    expect(screen.queryByText('Provisional best score')).toBeNull();
    expect(QuizRewardedBreakdown).not.toHaveBeenCalled();
    expect(screen.queryByText('Other')).toBeNull();
    expect(screen.queryByText('#2')).toBeNull();
    expect(
      jest.mocked(useQuizResultsLeaderboard).mock.lastCall?.[0].enabled
    ).toBe(true);
  });
  it('suppresses scores for revoked attempts and non-finite values', () => {
    jest.mocked(useQuizResultsLeaderboard).mockReturnValue({
      leaderboard: {
        currentPlayer: { ...currentPlayer, score: Number.NaN },
        entries: [],
        participantCount: 1,
        status: 'live',
      },
      leaderboardError: false,
      liveBoardHidden: false,
      participantCount: 1,
      isSelfSyncing: false,
    });
    const view = render(<QuizResultsPanel {...props} />);
    expect(screen.queryByText('Provisional best score')).toBeNull();
    jest.mocked(useQuizResultsLeaderboard).mockReturnValue({
      leaderboard: {
        currentPlayer,
        entries: [],
        participantCount: 1,
        status: 'live',
      },
      leaderboardError: false,
      liveBoardHidden: false,
      participantCount: 1,
      isSelfSyncing: false,
    });
    view.rerender(
      <QuizResultsPanel
        {...props}
        v2Result={{
          attemptId: 'attempt-1',
          availability: 'unavailable',
          reason: 'tester_revoked',
        }}
      />
    );
    expect(screen.queryByText('Provisional best score')).toBeNull();
  });

  it('hides the provisional best score once final results are published', () => {
    render(
      <QuizResultsPanel
        {...props}
        lifecycle="final"
        v2Result={{
          attemptId: 'attempt-1',
          availability: 'final',
          availableAt: '2026-01-01T00:00:00Z',
          rank: 3,
          score: 7,
          totalQuestions: 10,
        }}
      />
    );
    expect(screen.getByText('You placed #3')).toBeTruthy();
    expect(QuizRewardedBreakdown).toHaveBeenCalled();
    expect(screen.queryByText('Provisional best score')).toBeNull();
  });

  it('omits a missing current player even when entries exist', () => {
    jest.mocked(useQuizResultsLeaderboard).mockReturnValue({
      leaderboard: {
        currentPlayer: null,
        entries: [currentPlayer],
        participantCount: 1,
        status: 'live',
      },
      leaderboardError: false,
      liveBoardHidden: false,
      participantCount: 1,
      isSelfSyncing: false,
    });
    render(<QuizResultsPanel {...props} />);
    expect(screen.queryByText('Provisional best score')).toBeNull();
  });

  it('shows the live standings and the waiting ad as soon as the player finishes', () => {
    const rival = (rank: number) => ({
      ...currentPlayer,
      displayName: `Rival ${rank}`,
      isCurrentCustomer: false,
      rank,
      score: 10 - rank,
    });
    jest.mocked(useQuizResultsLeaderboard).mockReturnValue({
      leaderboard: {
        currentPlayer: { ...currentPlayer, rank: 4 },
        entries: [rival(1), rival(2), rival(3), { ...currentPlayer, rank: 4 }],
        participantCount: 4,
        status: 'live',
      },
      leaderboardError: false,
      liveBoardHidden: false,
      participantCount: 4,
      isSelfSyncing: false,
    });
    render(
      <QuizResultsPanel
        {...props}
        adSlot={<Text>Waiting ad</Text>}
        eventEndsAt={new Date(Date.now() + 60_000).toISOString()}
        serverNow={new Date().toISOString()}
      />
    );

    expect(screen.getByText('Live standings')).toBeTruthy();
    expect(screen.getByTestId('quiz-standings-podium')).toBeTruthy();
    expect(screen.getByText('Rival 1')).toBeTruthy();
    expect(screen.getByText(/Me\s+\(You\)/)).toBeTruthy();
    expect(screen.getByTestId('quiz-results-countdown')).toBeTruthy();
    expect(screen.getByText('Waiting ad')).toBeTruthy();
  });

  it('says standings open at the end when the server holds the live board back', () => {
    jest.mocked(useQuizResultsLeaderboard).mockReturnValue({
      leaderboard: null,
      leaderboardError: false,
      liveBoardHidden: true,
      participantCount: null,
      isSelfSyncing: false,
    });
    render(<QuizResultsPanel {...props} />);

    expect(screen.getByText('Standings open when the quiz ends.')).toBeTruthy();
    expect(screen.queryByLabelText('Loading standings')).toBeNull();
  });

  it('bugfix: the waiting ad showed under the "result unavailable" error', () => {
    render(
      <QuizResultsPanel
        {...props}
        adSlot={<Text>Waiting ad</Text>}
        v2Result={{
          attemptId: 'attempt-1',
          availability: 'unavailable',
          reason: 'tester_revoked',
        }}
      />
    );

    expect(screen.getByText('Quiz access ended')).toBeTruthy();
    expect(screen.queryByText('Waiting ad')).toBeNull();
  });

  it('bugfix: live standings waited for the first result poll before loading', () => {
    render(<QuizResultsPanel {...props} v2Result={null} />);

    expect(
      jest.mocked(useQuizResultsLeaderboard).mock.lastCall?.[0].enabled
    ).toBe(true);
    expect(screen.getByText('Live standings')).toBeTruthy();
  });

  it('syncs buzzer finishes without adding an unconfirmed player to the board', () => {
    jest.mocked(useQuizResultsLeaderboard).mockReturnValue({
      leaderboard: {
        currentPlayer: null,
        entries: [
          {
            displayName: 'O.T.I.T.O',
            isCurrentCustomer: false,
            rank: 1,
            score: 3,
            status: 'submitted',
            submittedAt: null,
            totalTimeSeconds: 20,
          },
        ],
        participantCount: 1,
        status: 'live',
      },
      leaderboardError: false,
      liveBoardHidden: false,
      participantCount: 1,
      isSelfSyncing: true,
    });
    render(<QuizResultsPanel {...props} submittedAt={null} />);

    expect(
      jest.mocked(useQuizResultsLeaderboard).mock.lastCall?.[0]
        .awaitingSelfEntry
    ).toBe(true);
    expect(screen.queryByText('bassey  (You)')).toBeNull();
    expect(screen.getByText('1 participant')).toBeTruthy();
  });

  it('shows an in-app shop CTA for finalized non-winners when sponsorProductSlug is set', () => {
    render(
      <QuizResultsPanel
        {...props}
        lifecycle="final"
        sponsorName="REDMI Nigeria"
        sponsorProductSlug="redmi-note-17-pro-max-5g"
        v2Result={{
          attemptId: 'attempt-1',
          availability: 'final',
          availableAt: new Date().toISOString(),
          rank: 2,
          score: 1,
          totalQuestions: 5,
        }}
      />
    );

    const shopButton = screen.getByRole('button', {
      name: 'Shop REDMI Nigeria on Ogabassey',
    });
    expect(shopButton).toBeTruthy();
    fireEvent.press(shopButton);
    expect(router.push).toHaveBeenCalledWith(
      '/product/redmi-note-17-pro-max-5g'
    );
  });
});

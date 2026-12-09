import { render, screen } from '@testing-library/react-native';
import type { QuizLeaderboard } from '@/services/quiz-types';
import { QuizResultsStandings } from './QuizResultsStandings';
import { createQuizStyles } from './QuizScreen.styles';
import type { QuizThemeColors } from './quiz-theme';

const colors: QuizThemeColors = {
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

describe('QuizResultsStandings', () => {
  it('renders participant count and the current player row', () => {
    const leaderboard: QuizLeaderboard = {
      currentPlayer: {
        displayName: 'Bassey',
        isCurrentCustomer: true,
        rank: 2,
        score: 8,
        status: 'completed',
        submittedAt: null,
        totalTimeSeconds: 12,
      },
      entries: [],
      participantCount: 4,
      status: 'published',
    };

    render(
      <QuizResultsStandings
        leaderboard={leaderboard}
        leaderboardError={false}
        participantCount={4}
        styles={createQuizStyles(colors)}
      />
    );

    expect(screen.getByText('Final standings')).toBeTruthy();
    expect(screen.getByText('12.00s')).toBeTruthy();
    expect(screen.getByLabelText('Avatar for Bassey')).toBeTruthy();
    expect(screen.getByText('4 participants')).toBeTruthy();
    expect(screen.getByText('Bassey  (You)')).toBeTruthy();
  });

  it('keeps the current player visible when their entry is below the top five', () => {
    const entries: QuizLeaderboard['entries'] = Array.from(
      { length: 7 },
      (_, index) => ({
        displayName: index === 6 ? 'Bassey' : `Player ${index + 1}`,
        isCurrentCustomer: index === 6,
        rank: index + 1,
        score: 10 - index,
        status: 'completed' as const,
        submittedAt: null,
        totalTimeSeconds: index + 1,
      })
    );

    render(
      <QuizResultsStandings
        leaderboard={{
          currentPlayer: null,
          entries,
          participantCount: 7,
          status: 'published',
        }}
        leaderboardError={false}
        participantCount={7}
        styles={createQuizStyles(colors)}
      />
    );

    expect(screen.getByText('Bassey  (You)')).toBeTruthy();
    expect(screen.getByLabelText('Rank 7, Bassey, score 4')).toBeTruthy();
  });

  it('bugfix: a held-back board plus a fetch error showed two status lines', () => {
    render(
      <QuizResultsStandings
        leaderboard={null}
        leaderboardError
        liveBoardHidden
        participantCount={null}
        styles={createQuizStyles(colors)}
      />
    );

    expect(
      screen.getByText(
        'Standings are reconnecting. Your result is safely recorded.'
      )
    ).toBeTruthy();
    expect(screen.queryByText('Standings open when the quiz ends.')).toBeNull();
  });

  it('shows optimistic self row and "Loading other player rankings…" instead of "0 participants" right after submit', () => {
    render(
      <QuizResultsStandings
        awaitingSelfEntry
        currentPlayerDisplayName="bassey"
        leaderboard={{
          currentPlayer: null,
          entries: [],
          participantCount: 0,
          status: 'live',
        }}
        leaderboardError={false}
        participantCount={0}
        styles={createQuizStyles(colors)}
      />
    );

    expect(screen.getByText('bassey  (You)')).toBeTruthy();
    expect(screen.getByText('Pending')).toBeTruthy();
    expect(screen.getByText('Loading other player rankings…')).toBeTruthy();
    expect(screen.getByText('1 participant')).toBeTruthy();
    expect(screen.queryByText('0 participants')).toBeNull();
  });

  it('shows participantCount and existing entries alongside optimistic self row and "Loading other player rankings…" when others are already listed', () => {
    render(
      <QuizResultsStandings
        awaitingSelfEntry
        currentPlayerDisplayName="bassey"
        leaderboard={{
          currentPlayer: null,
          entries: [
            {
              displayName: 'Ekei',
              isCurrentCustomer: false,
              rank: 1,
              score: 4,
              status: 'submitted',
              submittedAt: null,
              totalTimeSeconds: 21,
            },
          ],
          participantCount: 1,
          status: 'live',
        }}
        leaderboardError={false}
        participantCount={1}
        styles={createQuizStyles(colors)}
      />
    );

    expect(screen.getByText('bassey  (You)')).toBeTruthy();
    expect(screen.getByText('Updating rankings with your score…')).toBeTruthy();
    expect(screen.getByText('2 participants')).toBeTruthy();
    expect(screen.getByText('Ekei')).toBeTruthy();
  });

  it('shows optimistic self row and 4 participants when 3 other players already fill the podium', () => {
    render(
      <QuizResultsStandings
        awaitingSelfEntry
        currentPlayerDisplayName="bassey"
        leaderboard={{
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
            {
              displayName: 'wonder',
              isCurrentCustomer: false,
              rank: 2,
              score: 0,
              status: 'submitted',
              submittedAt: null,
              totalTimeSeconds: 40,
            },
            {
              displayName: 'Ekei',
              isCurrentCustomer: false,
              rank: 3,
              score: 0,
              status: 'submitted',
              submittedAt: null,
              totalTimeSeconds: 50,
            },
          ],
          participantCount: 3,
          status: 'live',
        }}
        leaderboardError={false}
        participantCount={3}
        styles={createQuizStyles(colors)}
      />
    );

    expect(screen.getByText('bassey  (You)')).toBeTruthy();
    expect(screen.getByText('Updating rankings with your score…')).toBeTruthy();
    expect(screen.getByText('4 participants')).toBeTruthy();
  });

  it('does not duplicate the optimistic self row when the current player is already on the podium', () => {
    render(
      <QuizResultsStandings
        awaitingSelfEntry
        currentPlayerDisplayName="bassey"
        leaderboard={{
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
            {
              displayName: 'bassey',
              isCurrentCustomer: true,
              rank: 2,
              score: 1,
              status: 'submitted',
              submittedAt: null,
              totalTimeSeconds: 30,
            },
            {
              displayName: 'wonder',
              isCurrentCustomer: false,
              rank: 3,
              score: 0,
              status: 'submitted',
              submittedAt: null,
              totalTimeSeconds: 40,
            },
          ],
          participantCount: 3,
          status: 'live',
        }}
        leaderboardError={false}
        participantCount={3}
        styles={createQuizStyles(colors)}
      />
    );

    expect(screen.queryByText('Pending')).toBeNull();
    expect(screen.queryByText('Updating rankings with your score…')).toBeNull();
    expect(screen.getByText('3 participants')).toBeTruthy();
  });
});

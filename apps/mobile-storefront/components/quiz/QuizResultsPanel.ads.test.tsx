import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { QuizResultsPanel } from './QuizResultsPanel';
import { createQuizStyles } from './QuizScreen.styles';
import type { QuizThemeColors } from './quiz-theme';

jest.mock('./QuizPrizeClaimPanel', () => ({
  QuizPrizeClaimPanel: () => null,
}));
jest.mock('expo-router', () => ({
  useNavigation: () => ({ isFocused: () => true, addListener: () => () => {} }),
  useRouter: () => ({ push: jest.fn() }),
}));
jest.mock('@/services/quiz-leaderboard', () => ({
  fetchQuizLeaderboard: jest.fn(),
}));
jest.mock('@/services/quiz-participant-count', () => ({
  fetchQuizParticipantCount: jest.fn(async () => 1),
}));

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

describe('QuizResultsPanel final-standings ad visibility', () => {
  it('keeps adSlot visible on non-winning final standings and hides it when a prize claim exists', () => {
    const base = {
      attemptId: 'attempt-1',
      availability: 'final' as const,
      availableAt: new Date(0).toISOString(),
      score: 7,
      totalQuestions: 10,
    };
    const { rerender } = render(
      <QuizResultsPanel
        adSlot={<Text>Results sponsored ad</Text>}
        legacyResult={null}
        lifecycle="final"
        styles={createQuizStyles(colors)}
        v2Result={{ ...base, rank: 4 }}
      />
    );

    expect(screen.getByText('Results sponsored ad')).toBeTruthy();

    rerender(
      <QuizResultsPanel
        adSlot={<Text>Results sponsored ad</Text>}
        legacyResult={null}
        lifecycle="final"
        styles={createQuizStyles(colors)}
        v2Result={{
          ...base,
          prizeClaim: {
            awardId: 'award-1',
            cartPath: '/ogabassey/cart',
            condition: null,
            productId: 'prod-1',
            variantId: null,
            voucherToken: 'token-1',
          },
          rank: 1,
        }}
      />
    );

    expect(screen.queryByText('Results sponsored ad')).toBeNull();
  });
});

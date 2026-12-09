import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { QuizGuideCard } from './QuizGuideCard';

jest.mock('@react-native-vector-icons/ionicons', () => 'Ionicons');

describe('QuizGuideCard', () => {
  it('renders how-it-works steps and official rules with 18+ free entry', () => {
    render(<QuizGuideCard />);

    expect(screen.getByTestId('quiz-guide-card')).toBeTruthy();
    expect(screen.getByText("How Santa's SuperQuiz works")).toBeTruthy();
    expect(screen.getByText('Official rules (18+)')).toBeTruthy();
    expect(screen.getByText(/sign in & confirm you are 18\+/i)).toBeTruthy();
    expect(
      screen.getByText(/answer fast — taps lock immediately/i)
    ).toBeTruthy();
    expect(
      screen.getByText(/entry is free for players aged 18\+/i)
    ).toBeTruthy();
    expect(screen.getByText(/no random draw/i)).toBeTruthy();
  });
});

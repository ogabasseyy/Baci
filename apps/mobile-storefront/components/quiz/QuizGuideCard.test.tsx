import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { QuizGuideCard } from './QuizGuideCard';

jest.mock('@react-native-vector-icons/ionicons', () => 'Ionicons');

describe('QuizGuideCard', () => {
  it('renders how-it-works steps and expands official rules on press', () => {
    render(<QuizGuideCard />);
    expect(screen.getByText(/claim your prize/i)).toBeTruthy();
    expect(screen.getByText(/no round is listed/i)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'SuperQuiz enquiries' })
    ).toBeTruthy();

    expect(screen.getByTestId('quiz-guide-card')).toBeTruthy();
    expect(screen.getByText("How Santa's SuperQuiz works")).toBeTruthy();
    expect(screen.getByText('FREE • 18+')).toBeTruthy();
    expect(screen.getByText(/sign in & confirm you are 18\+/i)).toBeTruthy();
    expect(
      screen.getByText(/prize quizzes are played in the free ogabassey app/i)
    ).toBeTruthy();
    expect(
      screen.getByText(/answer fast — taps lock immediately/i)
    ).toBeTruthy();

    const toggle = screen.getByRole('button', {
      name: 'Official rules and eligibility',
    });
    expect(toggle.props.accessibilityState).toEqual({ expanded: false });
    expect(screen.queryByTestId('quiz-guide-rules-list')).toBeNull();

    fireEvent.press(toggle);

    expect(toggle.props.accessibilityState).toEqual({ expanded: true });
    expect(screen.getByTestId('quiz-guide-rules-list')).toBeTruthy();
    expect(
      screen.getByText(/entry is free for players aged 18\+/i)
    ).toBeTruthy();
    expect(screen.getByText(/no random draw/i)).toBeTruthy();
  });
});

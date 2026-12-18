import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { QuizGuideSection } from './quiz-guide-section';

describe('QuizGuideSection', () => {
  it('renders the 4 how-it-works steps and 6 official rules with free-entry 18+ eligibility', () => {
    render(<QuizGuideSection />);
    expect(screen.getByText(/claim your prize/i)).toBeTruthy();
    expect(screen.getByText(/no round is listed/i)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'SuperQuiz enquiries' })
    ).toBeTruthy();

    expect(
      screen.getByRole('heading', { name: /how santa's superquiz works/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /official rules/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/sign in & confirm you are 18\+/i)).toBeInTheDocument();
    expect(screen.getByText(/answer fast — taps lock immediately/i)).toBeInTheDocument();
    expect(screen.getByText(/no random draw/i)).toBeInTheDocument();
    expect(
      screen.getByText(/entry is free for players aged 18\+/i)
    ).toBeInTheDocument();

    const lists = screen.getAllByRole('list');
    expect(lists).toHaveLength(2);
    expect(lists[0].querySelectorAll('li')).toHaveLength(4);
    expect(lists[1].querySelectorAll('li')).toHaveLength(6);
  });
});

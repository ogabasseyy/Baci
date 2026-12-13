import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { QuizAuthoringSidebar } from './quiz-authoring-sidebar';

describe('QuizAuthoringSidebar', () => {
  it('renders plan summary and enables Generate draft when valid', () => {
    render(
      <QuizAuthoringSidebar
        canSubmit={true}
        closesAt="2:05 PM"
        isGenerating={false}
        questionCount={5}
        timePerQuestionSeconds={10}
        timingValid={true}
      />
    );

    expect(screen.getByText('Quiz summary')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /generate draft/i })
    ).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a timing alert and disables submit when timing is invalid', () => {
    render(
      <QuizAuthoringSidebar
        canSubmit={false}
        closesAt=""
        isGenerating={false}
        questionCount={5}
        timePerQuestionSeconds={10}
        timingValid={false}
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      /universal end must be after the scheduled start/i
    );
    expect(
      screen.getByRole('button', { name: /generate draft/i })
    ).toBeDisabled();
  });
});

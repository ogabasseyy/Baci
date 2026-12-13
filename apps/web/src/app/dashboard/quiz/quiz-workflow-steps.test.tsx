import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { QuizWorkflowSteps } from './quiz-workflow-steps';

describe('QuizWorkflowSteps', () => {
  it('renders all three steps and highlights completed and current states', () => {
    render(<QuizWorkflowSteps currentStep={2} />);

    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('1.Configure');
    expect(items[0]).not.toHaveAttribute('aria-current');
    expect(items[0]?.className).toContain('emerald');
    expect(items[1]).toHaveTextContent('2.Review answers');
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[1]?.className).toContain('text-primary');
    expect(items[2]).toHaveTextContent('3.Launch');
    expect(items[2]).not.toHaveAttribute('aria-current');
    expect(items[2]?.className).toContain('text-muted-foreground');
  });
});

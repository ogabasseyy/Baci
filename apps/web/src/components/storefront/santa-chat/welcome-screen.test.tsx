import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WelcomeScreen } from './welcome-screen';

vi.mock('next/font/google', () => ({
  Mountains_of_Christmas: () => ({ className: 'mock-font' }),
}));

vi.mock('next/image', () => ({
  default: ({ alt, ...props }: Record<string, unknown>) => (
    // biome-ignore lint/performance/noImgElement: test mock
    <img alt={String(alt ?? '')} {...props} />
  ),
}));

describe('WelcomeScreen', () => {
  it('renders snowflakes and toggles them off and back on without losing the start action', () => {
    const onStart = vi.fn();
    const { container } = render(<WelcomeScreen onStart={onStart} />);

    expect(container.querySelectorAll('.snowflake').length).toBe(50);

    const toggleButton = screen.getByRole('button', { name: 'Stop snow' });
    expect(toggleButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(toggleButton);

    expect(container.querySelectorAll('.snowflake').length).toBe(0);
    const restartButton = screen.getByRole('button', { name: 'Start snow' });
    expect(restartButton).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Chat with Santa' }));
    expect(onStart).toHaveBeenCalledTimes(1);

    fireEvent.click(restartButton);
    expect(container.querySelectorAll('.snowflake').length).toBe(50);
    expect(screen.getByRole('button', { name: 'Stop snow' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });
});

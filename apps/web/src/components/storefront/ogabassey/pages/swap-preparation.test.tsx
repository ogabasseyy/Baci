import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SwapPreparation } from './swap-preparation';

describe('SwapPreparation', () => {
  it('renders swap preparation heading and trade-in checklist copy', () => {
    const { container } = render(<SwapPreparation />);

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'How to prepare your device for swap',
      })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/estimate trade-in value before you upgrade/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/back up your data, remove personal accounts/i)
    ).toBeInTheDocument();
    expect(
      container.querySelector('section.ogabassey-swap-preparation')
    ).not.toBeNull();
  });
});

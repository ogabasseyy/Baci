import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CartLoadingShell } from './cart-loading-shell';

describe('CartLoadingShell', () => {
  it('renders a single Cart heading and default accessible status text', () => {
    const { container } = render(<CartLoadingShell />);

    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent('Cart');

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Loading your cart…');
    expect(container.querySelector('.ogabassey-cart-page__layout')).not.toBeNull();
    expect(container.querySelector('.ogabassey-cart-page__summary')).not.toBeNull();
  });

  it('supports custom status text while adding link items', () => {
    render(<CartLoadingShell statusText="Adding items to cart…" />);

    expect(screen.getByRole('status')).toHaveTextContent(
      'Adding items to cart…'
    );
  });
});

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CategoryLayout from './layout';

describe('category layout', () => {
  it('eagerly styles category pages instead of waiting for first input', async () => {
    render(
      await CategoryLayout({
        params: Promise.resolve({ slug: 'ogabassey' }),
        children: <main>Category</main>,
      })
    );

    expect(screen.getByRole('main')).toHaveTextContent('Category');
    expect(
      screen.getByRole('main').closest('.storefront-variant-ogabassey')
    ).toHaveClass('storefront-mode-system');
  });
});

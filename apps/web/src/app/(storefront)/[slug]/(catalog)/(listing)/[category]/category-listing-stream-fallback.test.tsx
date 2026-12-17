import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CategoryListingStreamFallback } from './category-listing-stream-fallback';

describe('CategoryListingStreamFallback', () => {
  it('renders a compact status fallback without a full-screen grid skeleton', () => {
    render(<CategoryListingStreamFallback />);

    expect(
      screen.getByRole('status', { name: 'Loading product listing' })
    ).toHaveTextContent('Loading product listing');
  });
});

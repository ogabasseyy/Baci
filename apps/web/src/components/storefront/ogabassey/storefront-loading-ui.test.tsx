import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CommerceRouteLoading } from './storefront-loading-ui';

describe('CommerceRouteLoading', () => {
  it('renders accessible loading status with core CSS skeleton classes and no inline padding overrides', () => {
    render(<CommerceRouteLoading />);

    const status = screen.getByRole('status', { name: 'Loading commerce page' });
    expect(status).toHaveAttribute('aria-live', 'polite');

    const container = status.firstElementChild as HTMLElement | null;
    expect(container).not.toBeNull();
    expect(container).toHaveClass('storefront-page-skeleton');
    expect(container).not.toHaveClass('space-y-4');
    expect(container).not.toHaveAttribute('style');

    const heroCard = container?.firstElementChild as HTMLElement | null;
    expect(heroCard).toHaveClass('storefront-page-skeleton__hero');
    expect(heroCard).not.toHaveClass('space-y-3');
    expect(heroCard).not.toHaveAttribute('style');

    const headingSkeleton = heroCard?.firstElementChild as HTMLElement | null;
    expect(headingSkeleton).toHaveClass('storefront-page-skeleton__heading');
    expect(headingSkeleton).not.toHaveAttribute('style');
  });
});

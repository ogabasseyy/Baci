import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CommerceRouteLoading } from './storefront-loading-ui';

describe('CommerceRouteLoading', () => {
  it('renders accessible loading status with inline fallback styles before child CSS loads', () => {
    render(<CommerceRouteLoading />);

    const status = screen.getByRole('status', { name: 'Loading commerce page' });
    expect(status).toHaveAttribute('aria-live', 'polite');

    const container = status.firstElementChild as HTMLElement | null;
    expect(container).not.toBeNull();
    expect(container?.style.background).toBe('var(--store-background, #ffffff)');
    expect(container?.style.display).toBe('flex');
    expect(container?.style.flexDirection).toBe('column');

    const heroCard = container?.firstElementChild as HTMLElement | null;
    const headingSkeleton = heroCard?.firstElementChild as HTMLElement | null;
    expect(headingSkeleton?.style.height).toBe('2rem');
    expect(headingSkeleton?.style.width).toBe('75%');
  });
});

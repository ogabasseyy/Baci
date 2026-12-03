import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  StorefrontShellAnalyticsProvider,
  useIsStorefrontShellAnalyticsOwned,
} from './storefront-shell-analytics-context';

function OwnershipProbe() {
  const isOwned = useIsStorefrontShellAnalyticsOwned();
  return <span data-testid="ownership-state">{String(isOwned)}</span>;
}

describe('StorefrontShellAnalyticsProvider', () => {
  it('defaults to false when rendered outside the storefront shell provider', () => {
    render(<OwnershipProbe />);
    expect(screen.getByTestId('ownership-state')).toHaveTextContent('false');
  });

  it('reports true for descendants wrapped by StorefrontShellAnalyticsProvider', () => {
    render(
      <StorefrontShellAnalyticsProvider>
        <OwnershipProbe />
      </StorefrontShellAnalyticsProvider>
    );
    expect(screen.getByTestId('ownership-state')).toHaveTextContent('true');
  });
});

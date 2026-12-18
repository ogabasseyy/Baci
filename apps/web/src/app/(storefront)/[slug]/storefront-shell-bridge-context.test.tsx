import { render, screen } from '@testing-library/react';
import { useContext } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { StorefrontShellBridgeContext } from './storefront-shell-bridge-context';

function BridgeContextProbe() {
  const publish = useContext(StorefrontShellBridgeContext);
  return <span data-testid="has-publish">{String(publish !== null)}</span>;
}

describe('StorefrontShellBridgeContext', () => {
  it('defaults to null and provides publisher callback when wrapped', () => {
    const { rerender } = render(<BridgeContextProbe />);
    expect(screen.getByTestId('has-publish')).toHaveTextContent('false');

    rerender(
      <StorefrontShellBridgeContext.Provider value={vi.fn()}>
        <BridgeContextProbe />
      </StorefrontShellBridgeContext.Provider>
    );
    expect(screen.getByTestId('has-publish')).toHaveTextContent('true');
  });
});

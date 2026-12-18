import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StorefrontShellBridgeContext } from './storefront-shell-bridge-context';
import { StorefrontShellUnpublishedSync } from './storefront-shell-unpublished-sync';

describe('StorefrontShellUnpublishedSync', () => {
  it('publishes unpublished state to StorefrontShellBridgeContext and safely no-ops without one', () => {
    const publish = vi.fn();

    render(
      <StorefrontShellBridgeContext.Provider value={publish}>
        <StorefrontShellUnpublishedSync
          appearance={{ mode: 'system', variant: 'default' }}
        />
      </StorefrontShellBridgeContext.Provider>
    );

    expect(publish).toHaveBeenCalledWith({
      kind: 'unpublished',
      appearance: { mode: 'system', variant: 'default' },
    });

    const { container } = render(
      <StorefrontShellUnpublishedSync
        appearance={{ mode: 'light', variant: 'default' }}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });
});

import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StorefrontShellBridgeContext } from './storefront-shell-bridge-context';
import { StorefrontShellBridgeSync } from './storefront-shell-bridge-sync';

describe('StorefrontShellBridgeSync', () => {
  it('publishes ready state to StorefrontShellBridgeContext and safely no-ops without one', () => {
    const publish = vi.fn();
    const shellSnapshot = {
      merchant: {
        id: 'm-1',
        user_id: '',
        business_name: 'Gadget Hub',
        business_type: 'electronics',
        slug: 'gadget-hub',
        template_id: 'ogabassey',
        is_published: true,
      },
      routingMode: 'path' as const,
      basePath: '/gadget-hub',
      navigationCategories: [],
    };

    const chatwootConfig = {
      platformOrigin: 'https://chat.usebaci.com',
      storefrontOrigin: 'https://gadget-hub.usebaci.com',
      websiteToken: 'tok-1',
      storeSlug: 'gadget-hub',
    };

    render(
      <StorefrontShellBridgeContext.Provider value={publish}>
        <StorefrontShellBridgeSync
          appearance={{ mode: 'light', variant: 'ogabassey' }}
          chatwootConfig={chatwootConfig}
          shellSnapshot={shellSnapshot}
        />
      </StorefrontShellBridgeContext.Provider>
    );

    expect(publish).toHaveBeenCalledWith({
      kind: 'ready',
      appearance: { mode: 'light', variant: 'ogabassey' },
      chatwootConfig,
      experienceState: { status: 'none' },
      shellSnapshot,
    });

    const { container } = render(
      <StorefrontShellBridgeSync
        appearance={{ mode: 'light', variant: 'default' }}
        chatwootConfig={null}
        shellSnapshot={shellSnapshot}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });
});

import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ChatwootActiveAddons from './chatwoot-active-addons';
import type { ChatwootWidgetConfig } from './chatwoot-widget-config';

const mockUseChatwootCustomerLink = vi.fn();
const mockUseChatwootInlineCartBridge = vi.fn();

interface BridgeProps {
  storeSlug: string;
  widgetOrigin: string;
  checkoutEnabled: boolean;
  oxygenHostedOrigins?: readonly string[];
  oxygenSelfieOrigins?: readonly string[];
}

const bridgeSpy = vi.fn<(props: BridgeProps) => void>();

vi.mock('@/hooks/use-chatwoot-customer-link', () => ({
  useChatwootCustomerLink: (slug: string, enabled: boolean) =>
    mockUseChatwootCustomerLink(slug, enabled),
}));

vi.mock('./use-chatwoot-inline-cart-bridge', () => ({
  useChatwootInlineCartBridge: (enabled: boolean) =>
    mockUseChatwootInlineCartBridge(enabled),
}));

describe('ChatwootActiveAddons', () => {
  const baseConfig: ChatwootWidgetConfig = {
    platformOrigin: 'https://chat.baci.example',
    storefrontOrigin: 'https://ogabassey.com',
    websiteToken: 'token_1234567890abcdef',
    storeSlug: 'ogabassey',
    checkoutEnabled: true,
    oxygenHostedOrigins: ['https://pay.baci.example'],
    oxygenSelfieOrigins: ['https://selfie.baci.example'],
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('activates customer link and renders null when inline cart bridge is not loaded', () => {
    mockUseChatwootInlineCartBridge.mockReturnValue(null);

    const { container } = render(<ChatwootActiveAddons config={baseConfig} />);

    expect(mockUseChatwootCustomerLink).toHaveBeenCalledWith('ogabassey', true);
    expect(mockUseChatwootInlineCartBridge).toHaveBeenCalledWith(true);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders ChatwootInlineCartBridge with forwarded config and boolean checkoutEnabled', () => {
    const MockBridge = (props: BridgeProps) => {
      bridgeSpy(props);
      return <div data-testid="inline-cart-bridge" />;
    };
    mockUseChatwootInlineCartBridge.mockReturnValue(MockBridge);

    const { rerender } = render(<ChatwootActiveAddons config={baseConfig} />);

    expect(screen.getByTestId('inline-cart-bridge')).toBeInTheDocument();
    expect(bridgeSpy).toHaveBeenLastCalledWith({
      storeSlug: 'ogabassey',
      widgetOrigin: 'https://chat.baci.example',
      checkoutEnabled: true,
      oxygenHostedOrigins: ['https://pay.baci.example'],
      oxygenSelfieOrigins: ['https://selfie.baci.example'],
    });

    rerender(
      <ChatwootActiveAddons
        config={{ ...baseConfig, checkoutEnabled: undefined }}
      />
    );
    expect(bridgeSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ checkoutEnabled: false })
    );
  });
});

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StorefrontNativeChromeSlot } from './storefront-native-chrome-slot';
import { StorefrontNativeChromeVisibilityContext } from './storefront-native-chrome-visibility-context';

describe('StorefrontNativeChromeSlot', () => {
  it('renders children by default and hides them when visibility context is false', () => {
    const { rerender } = render(
      <StorefrontNativeChromeSlot>
        <div data-testid="native-chrome">Header Chrome</div>
      </StorefrontNativeChromeSlot>
    );

    expect(screen.getByTestId('native-chrome')).toBeInTheDocument();

    rerender(
      <StorefrontNativeChromeVisibilityContext.Provider value={false}>
        <StorefrontNativeChromeSlot>
          <div data-testid="native-chrome">Header Chrome</div>
        </StorefrontNativeChromeSlot>
      </StorefrontNativeChromeVisibilityContext.Provider>
    );

    expect(screen.queryByTestId('native-chrome')).not.toBeInTheDocument();
  });
});

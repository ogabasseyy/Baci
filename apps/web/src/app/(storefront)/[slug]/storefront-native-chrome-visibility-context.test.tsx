import { render, screen } from '@testing-library/react';
import { useContext } from 'react';
import { describe, expect, it } from 'vitest';
import { StorefrontNativeChromeVisibilityContext } from './storefront-native-chrome-visibility-context';

function VisibilityProbe() {
  const visible = useContext(StorefrontNativeChromeVisibilityContext);
  return <span data-testid="visible">{String(visible)}</span>;
}

describe('StorefrontNativeChromeVisibilityContext', () => {
  it('defaults to true and honors provider overrides', () => {
    const { rerender } = render(<VisibilityProbe />);
    expect(screen.getByTestId('visible')).toHaveTextContent('true');

    rerender(
      <StorefrontNativeChromeVisibilityContext.Provider value={false}>
        <VisibilityProbe />
      </StorefrontNativeChromeVisibilityContext.Provider>
    );
    expect(screen.getByTestId('visible')).toHaveTextContent('false');
  });
});

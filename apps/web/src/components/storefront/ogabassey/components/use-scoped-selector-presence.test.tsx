import { act, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it } from 'vitest';
import { useScopedSelectorPresence } from './use-scoped-selector-presence';

function HookProbe({
  selector,
  scopeSelector,
}: {
  selector?: string;
  scopeSelector?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const isPresent = useScopedSelectorPresence(ref, selector, scopeSelector);
  return (
    <div ref={ref} data-testid="probe">
      {isPresent ? 'present' : 'absent'}
    </div>
  );
}

describe('useScopedSelectorPresence', () => {
  it('returns false when selector is undefined', () => {
    const marker = document.createElement('div');
    marker.setAttribute('data-marker', '');
    document.body.appendChild(marker);

    try {
      const { unmount } = render(<HookProbe />);
      expect(screen.getByTestId('probe')).toHaveTextContent('absent');
      unmount();
    } finally {
      marker.remove();
    }
  });

  it('tracks selector presence on mount and dynamic mutations in document.body', async () => {
    const { unmount } = render(<HookProbe selector="[data-marker]" />);
    expect(screen.getByTestId('probe')).toHaveTextContent('absent');

    const marker = document.createElement('div');
    marker.setAttribute('data-marker', '');

    try {
      await act(async () => {
        document.body.appendChild(marker);
        await Promise.resolve();
      });
      expect(screen.getByTestId('probe')).toHaveTextContent('present');

      await act(async () => {
        marker.remove();
        await Promise.resolve();
      });
      expect(screen.getByTestId('probe')).toHaveTextContent('absent');
      unmount();
    } finally {
      marker.remove();
    }
  });

  it('ignores matching elements outside the nearest scopeSelector ancestor', async () => {
    const siblingShell = document.createElement('div');
    siblingShell.setAttribute('data-shell', '');
    const siblingMarker = document.createElement('div');
    siblingMarker.setAttribute('data-marker', '');
    siblingShell.appendChild(siblingMarker);
    document.body.appendChild(siblingShell);

    try {
      const { container, unmount } = render(
        <div data-shell="">
          <HookProbe
            scopeSelector="[data-shell]"
            selector="[data-marker]"
          />
        </div>
      );

      expect(screen.getByTestId('probe')).toHaveTextContent('absent');

      const ownShell = container.querySelector('[data-shell]');
      const ownMarker = document.createElement('div');
      ownMarker.setAttribute('data-marker', '');

      await act(async () => {
        ownShell?.appendChild(ownMarker);
        await Promise.resolve();
      });

      expect(screen.getByTestId('probe')).toHaveTextContent('present');
      unmount();
    } finally {
      siblingShell.remove();
    }
  });
});

import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDeferredActivation } from './use-deferred-activation';

function HookHarness({
  ignoreTouchInteraction = false,
}: {
  ignoreTouchInteraction?: boolean;
}) {
  const targetRef = useRef<HTMLButtonElement | null>(null);
  const isActivated = useDeferredActivation({
    activateOnIdle: false,
    ignoreTouchInteraction,
    interactionTargetRef: targetRef,
    timeoutMs: 0,
  });

  return (
    <button ref={targetRef} type="button">
      {isActivated ? 'Activated' : 'Idle'}
    </button>
  );
}

describe('useDeferredActivation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it('ignores touch tap and synthesized focusin when ignoreTouchInteraction is true, then activates on later keyboard focus', async () => {
    render(<HookHarness ignoreTouchInteraction />);

    const button = screen.getByRole('button');
    expect(button).toHaveTextContent('Idle');

    fireEvent.touchStart(button);
    fireEvent.pointerDown(button, { pointerType: 'touch' });
    fireEvent.focusIn(button);
    fireEvent.touchEnd(button);

    // Fast-forward inside the 500ms touch window: focusin remains suppressed
    await act(async () => {
      vi.advanceTimersByTime(200);
    });

    expect(button).toHaveTextContent('Idle');

    // Advance past the 500ms window: touch flag resets
    await act(async () => {
      vi.advanceTimersByTime(350);
    });

    fireEvent.focusIn(button);

    await act(async () => {
      await Promise.resolve();
    });

    expect(button).toHaveTextContent('Activated');
  });

  it('activates immediately when activateImmediately flips true and latches on subsequent renders', () => {
    function ImmediateHarness({ open }: { open: boolean }) {
      const isActivated = useDeferredActivation({
        activateImmediately: open,
        activateOnIdle: false,
        activateOnInteraction: false,
        timeoutMs: 0,
      });
      return <span>{isActivated ? 'Activated' : 'Idle'}</span>;
    }

    const { rerender } = render(<ImmediateHarness open={false} />);
    expect(screen.getByText('Idle')).toBeInTheDocument();

    rerender(<ImmediateHarness open />);
    expect(screen.getByText('Activated')).toBeInTheDocument();

    rerender(<ImmediateHarness open={false} />);
    expect(screen.getByText('Activated')).toBeInTheDocument();
  });

  it('activates on scroll when activateOnScroll is enabled', () => {
    function ScrollHarness() {
      const isActivated = useDeferredActivation({
        activateOnIdle: false,
        activateOnInteraction: false,
        activateOnScroll: true,
        timeoutMs: 0,
      });
      return <span>{isActivated ? 'Activated' : 'Idle'}</span>;
    }

    render(<ScrollHarness />);
    expect(screen.getByText('Idle')).toBeInTheDocument();

    act(() => {
      fireEvent.scroll(window);
    });
    expect(screen.getByText('Activated')).toBeInTheDocument();
  });
});

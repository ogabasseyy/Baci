import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import SocialPixelScript from './social-pixel-scripts';

vi.mock('next/script', () => ({
  default: ({
    id,
    strategy,
    onReady,
    children,
  }: {
    id?: string;
    strategy?: string;
    onReady?: () => void;
    children?: ReactNode;
  }) => (
    <div data-testid="next-script" data-id={id} data-strategy={strategy}>
      <button type="button" onClick={onReady}>
        Trigger Ready
      </button>
      <pre>{children}</pre>
    </div>
  ),
}));

describe('SocialPixelScript', () => {
  it('renders TikTok inline bootstrap script and fires onReady', () => {
    const onReady = vi.fn();

    render(
      <SocialPixelScript vendor="tiktok" pixelId="TTPIX99" onReady={onReady} />
    );

    const script = screen.getByTestId('next-script');
    expect(script).toHaveAttribute('data-id', 'tiktok-pixel-TTPIX99');
    expect(script).toHaveAttribute('data-strategy', 'afterInteractive');
    expect(script.textContent).toContain("ttq.load('TTPIX99')");
    expect(script.textContent).toContain("ttq.instance('TTPIX99').page()");

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Ready' }));
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('renders Snapchat inline bootstrap script and fires onReady', () => {
    const onReady = vi.fn();

    render(
      <SocialPixelScript
        vendor="snapchat"
        pixelId="snap-uuid-1"
        onReady={onReady}
      />
    );

    const script = screen.getByTestId('next-script');
    expect(script).toHaveAttribute('data-id', 'snapchat-pixel-snap-uuid-1');
    expect(script).toHaveAttribute('data-strategy', 'afterInteractive');
    expect(script.textContent).toContain("snaptr('init', 'snap-uuid-1')");
    expect(script.textContent).toContain(
      "snaptr('track', 'snap-uuid-1', 'PAGE_VIEW')"
    );

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Ready' }));
    expect(onReady).toHaveBeenCalledTimes(1);
  });
});

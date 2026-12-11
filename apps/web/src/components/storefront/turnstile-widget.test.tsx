import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TurnstileWidget } from './turnstile-widget';

vi.mock('next/script', () => ({
  default: ({ onReady }: { onReady?: () => void }) => {
    if (onReady) onReady();
    return null;
  },
}));

describe('TurnstileWidget', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', '');
    delete window.turnstile;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    delete window.turnstile;
  });

  it('renders nothing when NEXT_PUBLIC_TURNSTILE_SITE_KEY is unset', () => {
    const { container } = render(
      <TurnstileWidget action="newsletter_subscribe" onTokenChange={vi.fn()} />
    );

    expect(container.firstChild).toBeNull();
  });

  it('renders explicitly, invokes token callback, and resets on resetNonce change', () => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', '0x4AAAAAAGmKESoYyvymsdNZ');

    const renderMock = vi.fn((_el, opts) => {
      opts.callback('tok-abc');
      return 'widget-1';
    });
    const resetMock = vi.fn();
    const removeMock = vi.fn();
    window.turnstile = {
      render: renderMock,
      reset: resetMock,
      remove: removeMock,
    };

    const onTokenChange = vi.fn();
    const { rerender, unmount } = render(
      <TurnstileWidget
        action="newsletter_subscribe"
        onTokenChange={onTokenChange}
        resetNonce={0}
      />
    );

    expect(screen.getByTestId('turnstile-widget')).toBeInTheDocument();
    expect(renderMock).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({
        sitekey: '0x4AAAAAAGmKESoYyvymsdNZ',
        action: 'newsletter_subscribe',
      })
    );
    expect(onTokenChange).toHaveBeenCalledWith('tok-abc');

    rerender(
      <TurnstileWidget
        action="newsletter_subscribe"
        onTokenChange={onTokenChange}
        resetNonce={1}
      />
    );

    expect(onTokenChange).toHaveBeenCalledWith('');
    expect(resetMock).toHaveBeenCalledWith('widget-1');

    onTokenChange.mockClear();
    unmount();
    expect(onTokenChange).toHaveBeenCalledWith('');
    expect(removeMock).toHaveBeenCalledWith('widget-1');
  });
});

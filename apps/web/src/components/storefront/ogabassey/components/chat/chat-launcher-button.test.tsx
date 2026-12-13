import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChatLauncherButton } from './chat-launcher-button';

describe('ChatLauncherButton', () => {
  it('opens the ordinary chat from the festive launcher', () => {
    const openChat = vi.fn();
    render(
      <ChatLauncherButton
        className="launcher"
        isFestive
        label="Ask a question"
        onClick={openChat}
      />
    );

    const launcher = screen.getByRole('button', { name: 'Ask a question' });
    expect(launcher).toHaveClass('ogabassey-chat-button--santa');
    fireEvent.click(launcher);

    const svg = launcher.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg?.querySelector('image')).toBeNull();
    expect(launcher.querySelector('img')).toBeNull();
    expect(openChat).toHaveBeenCalledOnce();
  });

  it('prevents repeat clicks while the chat is loading', () => {
    const openChat = vi.fn();
    render(
      <ChatLauncherButton
        className="launcher"
        isFestive={false}
        isLoading
        label="Loading AI chat assistant"
        onClick={openChat}
      />
    );

    const launcher = screen.getByRole('button', {
      name: 'Loading AI chat assistant',
    });
    fireEvent.click(launcher);

    expect(launcher).toBeDisabled();
    expect(openChat).not.toHaveBeenCalled();
  });
});

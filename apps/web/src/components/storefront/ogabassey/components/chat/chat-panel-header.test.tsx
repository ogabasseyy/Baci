import { fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ChatPanelHeader } from './chat-panel-header';

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    <img alt={alt} src={src} />
  ),
}));

describe('ChatPanelHeader', () => {
  it('renders Ogabassey AI title in standard mode and closes on click', () => {
    const onClose = vi.fn();
    render(
      <ChatPanelHeader
        closeButtonRef={createRef()}
        isSanta={false}
        onClose={onClose}
        panelId="chat-1"
      />
    );

    expect(
      screen.getByRole('heading', { name: 'Ogabassey AI' })
    ).toHaveAttribute('id', 'chat-1-title');
    fireEvent.click(screen.getByRole('button', { name: 'Close chat' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders Santa AI avatar and title in santa mode', () => {
    render(
      <ChatPanelHeader
        closeButtonRef={createRef()}
        isSanta={true}
        onClose={vi.fn()}
        panelId="chat-2"
      />
    );

    expect(screen.getByAltText('Santa')).toBeInTheDocument();
    expect(screen.getByRole('heading')).toHaveTextContent('Santa AI');
  });
});

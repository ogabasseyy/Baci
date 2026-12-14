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

  it('renders Santa avatar and title in santa mode', () => {
    render(
      <ChatPanelHeader
        closeButtonRef={createRef()}
        isSanta={true}
        onClose={vi.fn()}
        panelId="chat-2"
      />
    );

    expect(screen.getByAltText('Santa')).toBeInTheDocument();
    expect(screen.getByRole('heading')).toHaveTextContent('Santa');
  });
});

it('keeps cart review and separate support behind distinct explicit actions', () => {
  const cart = vi.fn();
  const support = vi.fn();
  render(
    <ChatPanelHeader
      closeButtonRef={createRef()}
      isSanta
      onClose={vi.fn()}
      onCart={cart}
      onSupport={support}
      panelId="shopping"
    />
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Review cart and checkout' })
  );
  expect(cart).toHaveBeenCalledTimes(1);
  expect(support).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole('button', { name: 'Open separate support chat' })
  );
  expect(support).toHaveBeenCalledTimes(1);
});

it.each([
  [true, 'hover:bg-store-primary/80'],
  [false, 'hover:bg-store-background-text/5'],
] as const)('keeps all header actions themed in seasonal mode %s', (isSanta, hover) => {
  render(
    <ChatPanelHeader
      closeButtonRef={createRef()}
      isSanta={isSanta}
      onClose={vi.fn()}
      onCart={vi.fn()}
      onSupport={vi.fn()}
      panelId="themed-chat"
    />
  );
  for (const action of screen.getAllByRole('button')) {
    expect(action).toHaveClass(hover);
  }
});

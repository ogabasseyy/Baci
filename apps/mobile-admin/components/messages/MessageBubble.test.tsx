import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';
import type { InboxMessage } from '@/schemas/merchant-inbox';
import { MessageBubble } from './MessageBubble';

function baseMessage(overrides: Partial<InboxMessage> = {}): InboxMessage {
  return {
    id: 1,
    sender: 'store',
    kind: 'text',
    text: 'Hello there',
    createdAt: '2026-12-13T10:00:00Z',
    ...overrides,
  };
}

describe('MessageBubble', () => {
  it('renders customer, assistant, and system messages', () => {
    const { rerender } = render(
      <MessageBubble
        colors={LIGHT_COLORS}
        message={baseMessage({ sender: 'customer', text: 'Need help' })}
      />
    );
    expect(screen.getByTestId('message-customer')).toBeInTheDocument();
    expect(screen.getByText('Need help')).toBeInTheDocument();

    rerender(
      <MessageBubble
        colors={LIGHT_COLORS}
        message={baseMessage({ sender: 'assistant', text: 'Auto reply' })}
      />
    );
    expect(screen.getByText('Assistant (automatic reply)')).toBeInTheDocument();
    expect(screen.getByText('Auto reply')).toBeInTheDocument();

    rerender(
      <MessageBubble
        colors={LIGHT_COLORS}
        message={baseMessage({
          sender: 'system',
          text: 'Handed off to store team',
        })}
      />
    );
    expect(screen.getByText('Handed off to store team')).toBeInTheDocument();
  });

  it('shows Sending state for optimistic store bubbles without retry controls', () => {
    render(
      <MessageBubble
        colors={LIGHT_COLORS}
        message={baseMessage({
          clientMessageId: 'cid-1',
          deliveryStatus: 'sending',
        })}
      />
    );
    expect(screen.getByText(/You · Sending…/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Retry sending')).not.toBeInTheDocument();
  });

  it('wires retry and dismiss controls for failed and unconfirmed messages', () => {
    const onRetry = vi.fn();
    const onDismiss = vi.fn();
    const { rerender } = render(
      <MessageBubble
        colors={LIGHT_COLORS}
        message={baseMessage({
          clientMessageId: 'cid-fail',
          deliveryStatus: 'failed',
        })}
        onDismiss={onDismiss}
        onRetry={onRetry}
      />
    );
    expect(screen.getByText('Not sent · Tap to retry')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Retry sending'));
    expect(onRetry).toHaveBeenCalledWith('cid-fail');
    fireEvent.click(screen.getByLabelText('Discard unsent message'));
    expect(onDismiss).toHaveBeenCalledWith('cid-fail');

    rerender(
      <MessageBubble
        colors={LIGHT_COLORS}
        message={baseMessage({
          clientMessageId: 'cid-unconfirmed',
          deliveryStatus: 'unconfirmed',
        })}
        onRetry={onRetry}
      />
    );
    expect(
      screen.getByText('Could not confirm · Tap to check & retry')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Retry sending'));
    expect(onRetry).toHaveBeenCalledWith('cid-unconfirmed');
  });
});

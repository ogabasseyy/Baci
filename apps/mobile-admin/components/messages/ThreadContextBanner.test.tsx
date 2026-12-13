import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';
import type { InboxConversation } from '@/schemas/merchant-inbox';
import { ThreadContextBanner } from './ThreadContextBanner';

const prior: InboxConversation = {
  id: 14,
  status: 'resolved',
  unreadCount: 0,
  customerName: 'Dry Cherry',
  lastActivityAt: '2026-12-12T10:00:00Z',
  lastMessage: {
    id: 200,
    sender: 'customer',
    kind: 'text',
    text: 'Is this open box?',
    createdAt: '2026-12-12T10:00:00Z',
  },
};

describe('ThreadContextBanner', () => {
  it('renders nothing when neither refererPath nor priorChats exist', () => {
    const { container } = render(
      <ThreadContextBanner
        colors={LIGHT_COLORS}
        onOpenChat={vi.fn()}
        priorChats={[]}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows refererPath and expands previous chats to navigate on tap', () => {
    const onOpenChat = vi.fn();
    render(
      <ThreadContextBanner
        colors={LIGHT_COLORS}
        onOpenChat={onOpenChat}
        priorChats={[prior]}
        refererPath="/phones/iphone-15"
      />
    );
    expect(screen.getByText('Viewing /phones/iphone-15')).toBeInTheDocument();
    fireEvent.click(screen.getByText('1 previous chat'));
    fireEvent.click(screen.getByText('Is this open box?'));
    expect(onOpenChat).toHaveBeenCalledWith(14);
  });
});

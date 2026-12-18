import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { MerchantInboxMessage } from '@/schemas/merchant-inbox';
import { ConversationThread } from './conversation-thread';

function message(
  id: number,
  sender: MerchantInboxMessage['sender'] = 'customer'
): MerchantInboxMessage {
  return {
    id,
    sender,
    kind: 'text',
    text: `message ${id}`,
    createdAt: '2026-11-15T06:00:00.000Z',
  };
}

const SCROLL_HEIGHT = 2_000;
const CLIENT_HEIGHT = 400;
const AT_BOTTOM = SCROLL_HEIGHT - CLIENT_HEIGHT;

/** Gives the thread scroller a layout and a tracked scroll position. */
function layoutThread() {
  const scroller = screen.getByRole('list', { name: 'Messages' })
    .parentElement as HTMLElement;
  let scrollTop = AT_BOTTOM;
  Object.defineProperties(scroller, {
    scrollHeight: { configurable: true, value: SCROLL_HEIGHT },
    clientHeight: { configurable: true, value: CLIENT_HEIGHT },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      // Browsers clamp scrollTop to the furthest scrollable position.
      set: (value: number) => {
        scrollTop = Math.min(value, AT_BOTTOM);
      },
    },
  });
  return {
    position: () => scrollTop,
    scrollTo(distanceFromBottom: number) {
      scrollTop = AT_BOTTOM - distanceFromBottom;
      fireEvent.scroll(scroller);
    },
  };
}

describe('ConversationThread scrolling', () => {
  it('follows a new message while the merchant is at the latest message', () => {
    const { rerender } = render(
      <ConversationThread state="ready" messages={[message(1)]} />
    );
    const thread = layoutThread();
    thread.scrollTo(20);
    rerender(
      <ConversationThread state="ready" messages={[message(1), message(2)]} />
    );
    expect(thread.position()).toBe(AT_BOTTOM);
    expect(
      screen.queryByRole('button', { name: /new messages/i })
    ).not.toBeInTheDocument();
  });

  it('keeps the place of a merchant reading history and offers a jump', async () => {
    const { rerender } = render(
      <ConversationThread state="ready" messages={[message(1)]} />
    );
    const thread = layoutThread();
    thread.scrollTo(900);

    rerender(
      <ConversationThread state="ready" messages={[message(1), message(2)]} />
    );
    expect(thread.position()).toBe(AT_BOTTOM - 900);

    await userEvent.click(
      screen.getByRole('button', { name: /new messages/i })
    );
    expect(thread.position()).toBe(AT_BOTTOM);
    expect(
      screen.queryByRole('button', { name: /new messages/i })
    ).not.toBeInTheDocument();
  });

  it('jumps to the reply this browser just had accepted', () => {
    const { rerender } = render(
      <ConversationThread state="ready" messages={[message(1)]} />
    );
    const thread = layoutThread();
    thread.scrollTo(900);
    rerender(
      <ConversationThread
        state="ready"
        ownReplyId={2}
        messages={[message(1), message(2, 'store')]}
      />
    );
    expect(thread.position()).toBe(AT_BOTTOM);
  });

  it('does not jump for a store message sent from elsewhere', () => {
    const { rerender } = render(
      <ConversationThread state="ready" messages={[message(1)]} />
    );
    const thread = layoutThread();
    thread.scrollTo(900);
    rerender(
      <ConversationThread
        state="ready"
        ownReplyId={null}
        messages={[message(1), message(2, 'store')]}
      />
    );
    expect(thread.position()).toBe(AT_BOTTOM - 900);
    expect(
      screen.getByRole('button', { name: /new messages/i })
    ).toBeInTheDocument();
  });

  it('clears the jump button once the merchant scrolls back down', () => {
    const { rerender } = render(
      <ConversationThread state="ready" messages={[message(1)]} />
    );
    const thread = layoutThread();
    thread.scrollTo(900);
    rerender(
      <ConversationThread state="ready" messages={[message(1), message(2)]} />
    );
    expect(
      screen.getByRole('button', { name: /new messages/i })
    ).toBeInTheDocument();
    thread.scrollTo(10);
    expect(
      screen.queryByRole('button', { name: /new messages/i })
    ).not.toBeInTheDocument();
  });

  it('moves only its own scroller, never the page', () => {
    const before = window.scrollY;
    const { rerender } = render(
      <ConversationThread state="ready" messages={[message(1)]} />
    );
    layoutThread();
    rerender(
      <ConversationThread state="ready" messages={[message(1), message(2)]} />
    );
    expect(window.scrollY).toBe(before);
  });
});

describe('ConversationThread rich Ekaette attachments', () => {
  it('renders comparison card, official specs with safe https link, and delivery quote', () => {
    const richMessage: MerchantInboxMessage = {
      ...message(10, 'assistant'),
      text: 'Here is how they compare.',
      comparisonCard: {
        title: 'Compare products',
        items: [
          {
            slug: 'iphone-15-pro',
            name: 'iPhone 15 Pro',
            brand: 'Apple',
            priceLabel: '₦1,450,000',
            availability: 'in_stock',
            variantSummary: '256GB · New',
          },
          {
            slug: 'samsung-s24-ultra',
            name: 'Samsung S24 Ultra',
            brand: 'Samsung',
            priceLabel: '₦1,350,000',
            availability: 'out_of_stock',
          },
        ],
      },
      specHighlights: [
        {
          productName: 'iPhone 15 Pro',
          topic: 'MagSafe support',
          summary: 'Supports MagSafe up to 15W.',
          source: 'https://support.apple.com/iphone-15-pro',
        },
        {
          productName: 'Bad Link Device',
          topic: 'display specifications',
          summary: '6.1-inch OLED.',
          source: 'javascript:alert(1)',
        },
      ],
      deliveryQuote: {
        state: 'Lagos',
        currency: 'NGN',
        timelineNote: 'Same-day or next-day delivery within Lagos.',
        options: [
          {
            displayName: 'GIGL Express',
            price: 4500,
            currency: 'NGN',
            deliveryRange: '1-2 business days',
          },
        ],
      },
    };

    render(<ConversationThread state="ready" messages={[richMessage]} />);

    expect(screen.getByRole('table')).toHaveTextContent('iPhone 15 Pro');
    expect(screen.getByText('₦1,450,000')).toBeInTheDocument();
    expect(screen.getByText('256GB · New')).toBeInTheDocument();
    expect(screen.getByText('Out of stock')).toBeInTheDocument();

    const sourceLinks = screen.getAllByRole('link', { name: 'Source' });
    expect(sourceLinks).toHaveLength(1);
    expect(sourceLinks[0]).toHaveAttribute(
      'href',
      'https://support.apple.com/iphone-15-pro'
    );
    expect(sourceLinks[0]).toHaveAttribute('rel', 'noopener noreferrer');

    expect(screen.getByText('Delivery to Lagos')).toBeInTheDocument();
    expect(screen.getByText(/GIGL Express/)).toBeInTheDocument();
    expect(screen.getByText(/4,500/)).toBeInTheDocument();
  });

  it('keeps Load earlier messages available when the newest visible page is empty', async () => {
    const onLoadEarlier = vi.fn();
    render(
      <ConversationThread
        state="ready"
        messages={[]}
        hasOlder
        onLoadEarlier={onLoadEarlier}
      />
    );
    const btn = screen.getByRole('button', { name: 'Load earlier messages' });
    await userEvent.click(btn);
    expect(onLoadEarlier).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText('No visible messages on this page.')
    ).toBeInTheDocument();
  });
});

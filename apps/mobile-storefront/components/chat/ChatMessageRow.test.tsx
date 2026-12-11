import { describe, expect, it } from '@jest/globals';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, Linking } from 'react-native';
import { ChatMessageRow } from './ChatMessageRow';
import type { ChatMessage } from './types';

jest.mock('@/hooks/use-merchant', () => ({
  useMerchant: () => ({ data: { payout_currency: 'NGN' } }),
}));

const colors = {
  border: '#DDDDDD',
  card: '#FFFFFF',
  muted: '#F2F2F2',
  text: '#111111',
};

const baseMessage: ChatMessage = {
  id: 'message-1',
  role: 'model',
  text: 'How can I help?',
  timestamp: new Date('2026-05-01T00:00:00.000Z'),
};

describe('ChatMessageRow', () => {
  it.each([
    ['iphone-11', true],
    ['../checkout', false],
  ])('keeps festive shopping readable with product slug %s', (slug, hasCard) => {
    render(
      <ChatMessageRow
        item={{
          ...baseMessage,
          text: 'The iPhone 11 is available.',
          events: [
            {
              type: 'present_products',
              intent: 'details',
              title: 'Phone',
              products: [
                {
                  id: 'iphone-11',
                  name: 'iPhone 11',
                  price: 250000,
                  stock: 1,
                  slug,
                  brand: null,
                  category: null,
                  description: null,
                  imageUrl: null,
                  manageStock: true,
                  hasVariants: true,
                },
              ],
            },
          ],
        }}
        festive
        santaMode={false}
        colors={colors}
      />
    );
    expect(screen.getByText('The iPhone 11 is available.')).toBeOnTheScreen();
    expect(
      screen.getByTestId('santa-head-avatar', { includeHiddenElements: true })
    ).toBeOnTheScreen();
    const options = screen.queryByRole('button', {
      name: 'View iPhone 11, View options',
    });
    if (hasCard) expect(options).toBeOnTheScreen();
    else expect(options).toBeNull();
  });
  it('renders the AI avatar for assistant messages', () => {
    const { UNSAFE_getByProps } = render(
      <ChatMessageRow item={baseMessage} santaMode={false} colors={colors} />
    );

    expect(screen.getByText('How can I help?')).toBeOnTheScreen();
    expect(UNSAFE_getByProps({ children: '✨' })).toBeTruthy();
  });

  it('renders user messages without the AI avatar', () => {
    render(
      <ChatMessageRow
        item={{ ...baseMessage, role: 'user', text: 'Show me phones' }}
        santaMode={false}
        colors={colors}
      />
    );

    expect(screen.getByText('Show me phones')).toBeOnTheScreen();
    expect(screen.queryByText('✨')).toBeNull();
  });

  it('keeps user messages avatar-free in santa mode', () => {
    render(
      <ChatMessageRow
        item={{ ...baseMessage, role: 'user', text: 'Show me phones' }}
        santaMode={true}
        colors={colors}
      />
    );

    expect(screen.getByText('Show me phones')).toBeOnTheScreen();
    expect(screen.queryByText('✨')).toBeNull();
    expect(screen.queryByTestId('santa-head-avatar')).toBeNull();
  });

  it('uses the Santa avatar in santa mode', () => {
    render(
      <ChatMessageRow item={baseMessage} santaMode={true} colors={colors} />
    );

    expect(
      screen.getByTestId('santa-head-avatar', { includeHiddenElements: true })
    ).toHaveStyle({
      width: 32,
      height: 32,
    });
  });

  it('opens verified storefront product links in assistant messages', () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const url = 'https://ogabassey.com/smartphones/iphone-16';
    render(
      <ChatMessageRow
        item={{ ...baseMessage, text: `Choose a product: ${url}` }}
        santaMode={false}
        colors={colors}
      />
    );
    fireEvent.press(screen.getByRole('link', { name: url }));
    expect(open).toHaveBeenCalledWith(url);
    open.mockRestore();
  });

  it.each([
    'https://support.apple.com/en-ng/111831',
    'https://support.apple.com/en-ng/111831!',
  ])('opens the exact verified citation %s while leaving other URLs inert', (source) => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const otherBrand = 'https://www.samsung.com/';
    const spoof = 'https://support.apple.com.example.com/111831';
    const redirect = 'https://www.google.com/url?q=https%3A%2F%2Fexample.com';
    render(
      <ChatMessageRow
        item={{
          ...baseMessage,
          text: `Source: ${source}\nSource: ${otherBrand}\nSource: ${spoof}\nSource: ${redirect}`,
          verifiedSources: [source, spoof, redirect],
        }}
        santaMode={false}
        colors={colors}
      />
    );
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    fireEvent.press(screen.getByRole('link', { name: source }));
    expect(open).toHaveBeenCalledWith(source);
    open.mockRestore();
  });

  it('tells the shopper when iOS cannot open an allowed link', async () => {
    const url = 'https://ogabassey.com/smartphones/iphone-16';
    const open = jest
      .spyOn(Linking, 'openURL')
      .mockRejectedValue(new Error('No handler'));
    const alert = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      render(
        <ChatMessageRow
          item={{ ...baseMessage, text: url }}
          santaMode={false}
          colors={colors}
        />
      );
      fireEvent.press(screen.getByRole('link', { name: url }));
      await waitFor(() =>
        expect(alert).toHaveBeenCalledWith(
          'Couldn’t open link',
          'Please try again.'
        )
      );
      expect(screen.getByText(url)).toBeOnTheScreen();
    } finally {
      open.mockRestore();
      alert.mockRestore();
    }
  });

  it('keeps sentence punctuation out of storefront link targets', () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const phone = 'https://ogabassey.com/smartphones/iphone-16';
    const charger = 'https://ogabassey.com/accessories/charger';
    render(
      <ChatMessageRow
        item={{ ...baseMessage, text: `See (${phone}), or ${charger}.` }}
        santaMode={false}
        colors={colors}
      />
    );
    expect(
      screen.getByText(`See (${phone}), or ${charger}.`)
    ).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('link', { name: phone }));
    fireEvent.press(screen.getByRole('link', { name: charger }));
    expect(open).toHaveBeenNthCalledWith(1, phone);
    expect(open).toHaveBeenNthCalledWith(2, charger);
    open.mockRestore();
  });

  it('preserves balanced parentheses in a storefront link', () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const url = 'https://ogabassey.com/search?q=charger(20W)';
    render(
      <ChatMessageRow
        item={{ ...baseMessage, text: `See (${url}).` }}
        santaMode={false}
        colors={colors}
      />
    );
    expect(screen.getByText(`See (${url}).`)).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('link', { name: url }));
    expect(open).toHaveBeenCalledWith(url);
    open.mockRestore();
  });

  it('does not turn lookalike URLs into links', () => {
    render(
      <ChatMessageRow
        item={{
          ...baseMessage,
          text: 'https://ogabassey.com.evil.example/product',
        }}
        santaMode={false}
        colors={colors}
      />
    );
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('does not turn a user-provided storefront URL into a link', () => {
    render(
      <ChatMessageRow
        item={{
          ...baseMessage,
          role: 'user',
          text: 'https://ogabassey.com/account/orders',
        }}
        santaMode={false}
        colors={colors}
      />
    );
    expect(screen.queryByRole('link')).toBeNull();
  });
});

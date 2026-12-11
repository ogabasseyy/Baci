import type { StorefrontAgentUiEvent } from '@baci/shared/contracts/storefront-agent-ui';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { ChatProductCards } from './ChatProductCards';

const mockPush = jest.fn();
let mockCurrency: string | undefined = 'NGN';
jest.mock('@/hooks/use-merchant', () => ({
  useMerchant: () => ({ data: { payout_currency: mockCurrency } }),
}));
const mockCloseChat = jest.fn();
jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockPush(...args) },
}));
jest.mock('@/stores/ui-store', () => ({
  useUIStore: { getState: () => ({ closeChat: mockCloseChat }) },
}));

const colors = { border: '#ddd', muted: '#eee', text: '#111' };
const events: StorefrontAgentUiEvent[] = [
  {
    type: 'present_products',
    intent: 'details',
    title: 'Phone comparison',
    products: [
      {
        id: '1',
        slug: 'iphone-11',
        name: 'iPhone 11',
        category: 'Phones',
        description: null,
        brand: 'Apple',
        stock: 0,
        hasVariants: true,
        manageStock: true,
        price: 200000,
        imageUrl: 'https://cdn.ogabassey.com/iphone.jpg',
      },
      {
        id: '2',
        slug: 'galaxy-s22-ultra',
        name: 'Galaxy S22 Ultra',
        category: 'Phones',
        description: null,
        brand: 'Samsung',
        stock: 0,
        hasVariants: false,
        manageStock: true,
        price: 300000,
        imageUrl: null,
      },
    ],
  },
];

describe('ChatProductCards', () => {
  it('renders both products once, including missing image and stock states', () => {
    render(
      <ChatProductCards events={[...events, ...events]} colors={colors} />
    );
    expect(screen.getAllByRole('button')).toHaveLength(2);
    expect(
      screen.getByRole('button', { name: 'View iPhone 11, View options' })
    ).toBeOnTheScreen();
    expect(
      screen.getByRole('button', {
        name: 'View Galaxy S22 Ultra, Out of stock',
      })
    ).toBeOnTheScreen();
    expect(screen.queryByText('₦200,000')).toBeNull();
    expect(
      screen.getByTestId('chat-product-image', { includeHiddenElements: true })
    ).toHaveProp('source', [
      expect.objectContaining({
        width: expect.any(Number),
        height: expect.any(Number),
      }),
    ]);
  });

  it('formats the price in the current merchant currency', () => {
    mockCurrency = 'USD';
    try {
      render(
        <ChatProductCards
          events={[
            {
              ...events[0],
              products: [{ ...events[0].products[1], price: 500, stock: 2 }],
            },
          ]}
          colors={colors}
        />
      );
      expect(
        screen.getByRole('button', { name: /View Galaxy S22 Ultra, .*\$500/ })
      ).toBeOnTheScreen();
      expect(screen.queryByText('₦500')).toBeNull();
    } finally {
      mockCurrency = 'NGN';
    }
  });

  it('uses an availability label for a simple product with unknown counted stock', () => {
    const product = { ...events[0].products[1], stock: null };
    render(
      <ChatProductCards
        colors={colors}
        events={[{ ...events[0], products: [product] }]}
      />
    );
    expect(
      screen.getByRole('button', {
        name: 'View Galaxy S22 Ultra, Check availability',
      })
    ).toBeOnTheScreen();
  });

  it('links to the listing without guessing its currency while merchant data is unresolved', () => {
    mockCurrency = undefined;
    try {
      render(
        <ChatProductCards
          events={[
            {
              ...events[0],
              products: [{ ...events[0].products[1], price: 500, stock: 2 }],
            },
          ]}
          colors={colors}
        />
      );
      expect(
        screen.getByRole('button', {
          name: 'View Galaxy S22 Ultra, View price',
        })
      ).toBeOnTheScreen();
      expect(screen.queryByText('₦500')).toBeNull();
    } finally {
      mockCurrency = 'NGN';
    }
  });

  it('keeps the card accessible if the device rejects its currency formatter', () => {
    mockCurrency = 'ZZZ';
    const original = Intl.NumberFormat;
    const formatter = jest
      .spyOn(Intl, 'NumberFormat')
      .mockImplementation((locale, options) => {
        if (options?.currency === 'ZZZ')
          throw new RangeError('Unsupported currency on this device');
        return new original(locale, options);
      });
    try {
      render(
        <ChatProductCards
          events={[
            {
              ...events[0],
              products: [{ ...events[0].products[1], stock: 2 }],
            },
          ]}
          colors={colors}
        />
      );
      expect(
        screen.getByRole('button', {
          name: 'View Galaxy S22 Ultra, View price',
        })
      ).toBeOnTheScreen();
    } finally {
      formatter.mockRestore();
      mockCurrency = 'NGN';
    }
  });

  it('shows placeholders for unavailable and non-HTTPS thumbnails', () => {
    render(
      <ChatProductCards
        events={[
          {
            ...events[0],
            products: [
              {
                ...events[0].products[0],
                imageUrl: 'http://example.com/phone.jpg',
              },
              events[0].products[1],
            ],
          },
        ]}
        colors={colors}
      />
    );
    expect(
      screen.getAllByTestId('chat-product-image-placeholder', {
        includeHiddenElements: true,
      })
    ).toHaveLength(2);
  });

  it('renders a secure thumbnail regardless of protocol casing', () => {
    render(
      <ChatProductCards
        events={[
          {
            ...events[0],
            products: [
              {
                ...events[0].products[0],
                imageUrl: 'HTTPS://cdn.ogabassey.com/iphone.jpg',
              },
            ],
          },
        ]}
        colors={colors}
      />
    );
    expect(
      screen.queryByTestId('chat-product-image-placeholder', {
        includeHiddenElements: true,
      })
    ).toBeNull();
  });

  it('closes chat and opens the native product page for variant selection', () => {
    render(<ChatProductCards events={events} colors={colors} />);
    fireEvent.press(
      screen.getByRole('button', { name: 'View iPhone 11, View options' })
    );
    expect(mockCloseChat).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/product/[slug]',
      params: { slug: 'iphone-11' },
    });
  });

  it('keeps the conversation open and shows an error if navigation cannot start', () => {
    mockCloseChat.mockClear();
    mockPush.mockImplementationOnce(() => {
      throw new Error('Navigation unavailable');
    });
    const showAlert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      render(<ChatProductCards events={events} colors={colors} />);
      fireEvent.press(
        screen.getByRole('button', { name: 'View iPhone 11, View options' })
      );
      expect(mockCloseChat).not.toHaveBeenCalled();
      expect(showAlert).toHaveBeenCalledWith(
        'Couldn’t open product',
        'Please try again.'
      );
    } finally {
      showAlert.mockRestore();
    }
  });

  it('opens a catalog card by product ID even when the display slug is cased and dotted', () => {
    const id = '123e4567-e89b-12d3-a456-426614174000';
    const product = {
      ...events[0].products[0],
      id,
      slug: 'iPhone-11.midnight',
    };
    render(
      <ChatProductCards
        events={[{ ...events[0], products: [product] }]}
        colors={colors}
      />
    );
    fireEvent.press(
      screen.getByRole('button', { name: 'View iPhone 11, View options' })
    );
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/product/[slug]',
      params: { slug: id },
    });
  });

  it.each([
    '../checkout',
    '.',
    'a..b',
  ])('omits a product with an unusable native slug %s', (slug) => {
    render(
      <ChatProductCards
        events={[
          {
            ...events[0],
            products: [{ ...events[0].products[0], slug }],
          },
        ]}
        colors={colors}
      />
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
});

import type { StorefrontAgentUiEvent } from '@baci/shared/contracts/storefront-agent-ui';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ChatProductCards } from './ChatProductCards';

const mockPush = jest.fn();
jest.mock('@/hooks/use-merchant', () => ({
  useMerchant: () => ({ data: { payout_currency: 'NGN' } }),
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
    ],
  },
];

it('opens the catalog variant selected in chat', () => {
  const variantId = 'af198260-f0d7-4f89-ae4b-f5a055759001';
  render(
    <ChatProductCards
      colors={colors}
      events={[
        {
          ...events[0],
          products: [
            {
              ...events[0].products[0],
              selection: { variant_id: variantId },
            },
          ],
        },
      ]}
    />
  );
  fireEvent.press(
    screen.getByRole('button', { name: 'View iPhone 11, View options' })
  );
  expect(mockPush).toHaveBeenLastCalledWith({
    pathname: '/product/[slug]',
    params: { slug: 'iphone-11', variant_id: variantId },
  });
});

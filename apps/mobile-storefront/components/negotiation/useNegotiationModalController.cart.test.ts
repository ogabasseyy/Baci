import { describe, expect, it, jest } from '@jest/globals';
import { act } from '@testing-library/react-native';
import { Alert } from 'react-native';
import type { CartItem } from '@/stores/cart-store';
import {
  createCartItem,
  mockFrom,
  mockGetUser,
  mockInsert,
  renderController,
} from './negotiation-controller.test-utils';

describe('useNegotiationModalController.cart', () => {
  it('submits whole-cart review requests with a cart snapshot and summary', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { email: 'buyer@example.com', id: 'customer-1' } },
    });
    const cartItems: CartItem[] = [
      createCartItem({
        brand: 'Apple',
        image_url: 'https://cdn.example/iphone.png',
        quantity: 1,
        storage: '256GB',
        variant_attributes: { color: 'Blue' },
      }),
      createCartItem({
        id: 'line-2',
        name: 'Galaxy S24',
        price: 900000,
        product_id: 'product-2',
        quantity: 2,
        storage: '128GB',
        slug: 'galaxy-s24',
      }),
    ];
    const { result } = renderController({
      cartItems,
      currentPrice: 2100000,
      itemInfo: null,
      type: 'total',
    });

    act(() => {
      result.current.setOffer('₦1,950,000');
      result.current.setUploadLink(' https://proof.example/listing ');
    });
    await act(async () => {
      await result.current.handleUploadSubmit();
    });

    expect(mockFrom).toHaveBeenCalledWith('negotiation_requests');
    expect(mockInsert).toHaveBeenCalledWith({
      cart_snapshot: [
        {
          brand: 'Apple',
          image: 'https://cdn.example/iphone.png',
          name: 'iPhone 15 Pro',
          price: 1200000,
          product_id: 'product-1',
          quantity: 1,
          variant_attributes: { color: 'Blue', storage: '256GB' },
        },
        {
          name: 'Galaxy S24',
          price: 900000,
          product_id: 'product-2',
          quantity: 2,
          variant_attributes: { storage: '128GB' },
        },
      ],
      customer_id: 'customer-1',
      customer_email: 'buyer@example.com',
      customer_phone: null,
      evidence_url: 'https://proof.example/listing',
      item_info: {
        current_price: 2100000,
        image: 'https://cdn.example/iphone.png',
        name: '3 items: iPhone 15 Pro, Galaxy S24',
      },
      merchant_id: 'merchant-1',
      offered_price: 1950000,
      id: expect.any(String),
      session_id: 'session-123',
      status: 'pending',
      type: 'total',
    });
    expect(result.current.status).toBe('submitted');
    expect(result.current.message).toBe(
      "Request submitted! We'll notify you as soon as the merchant reviews your offer."
    );
  });

  it('fails closed when a whole-cart request has no cart snapshot', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const { result } = renderController({
      cartItems: [],
      itemInfo: null,
      type: 'total',
    });

    act(() => {
      result.current.setOffer('₦90,000');
      result.current.setUploadLink('https://proof.example/listing');
      result.current.setPhone('0803 123 4567');
    });
    await act(async () => {
      await result.current.handleUploadSubmit();
    });

    expect(mockInsert).not.toHaveBeenCalled();
    expect(result.current.status).toBe('upload');
    expect(alertSpy).toHaveBeenCalledWith(
      'Error',
      'Whole-cart negotiations require at least one cart item.'
    );
  });
});

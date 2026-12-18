import { render, screen } from '@testing-library/react-native';

const mockRedvaultProps = jest.fn();
const mockLocationProps = jest.fn();
const mockPaymentProps = jest.fn();

jest.mock('./redvault/RedvaultOrderReview', () => ({
  RedvaultOrderReview: (props: Record<string, unknown>) => {
    mockRedvaultProps(props);
    const { Text } = require('react-native');
    const { createElement } = require('react');
    return createElement(Text, { testID: 'redvault-review' }, 'redvault');
  },
}));

jest.mock('./pickers/CheckoutLocationPickers', () => ({
  CheckoutLocationPickers: (props: Record<string, unknown>) => {
    mockLocationProps(props);
    const { Text } = require('react-native');
    const { createElement } = require('react');
    return createElement(Text, { testID: 'location-overlays' }, 'location');
  },
}));

jest.mock('./CheckoutPaymentOverlays', () => ({
  CheckoutPaymentOverlays: (props: Record<string, unknown>) => {
    mockPaymentProps(props);
    const { Text } = require('react-native');
    const { createElement } = require('react');
    return createElement(Text, { testID: 'payment-overlays' }, 'payment');
  },
}));

import { CheckoutOverlays } from './CheckoutOverlays';

describe('CheckoutOverlays', () => {
  it('renders payment and review without location picker overlays', () => {
    const closeRedvaultReview = jest.fn();
    const clearCart = jest.fn();
    const colors = { primary: '#000' };
    const crypto = { enabled: true };
    const oxygenConflict = {
      openOrder: null,
      requestChoice: jest.fn(),
      resolveChoice: jest.fn(),
    };
    const redvaultReview = { orderId: 'order-1' };

    render(
      <CheckoutOverlays
        redvaultReview={redvaultReview as never}
        closeRedvaultReview={closeRedvaultReview}
        colors={colors as never}
        crypto={crypto as never}
        oxygenConflict={oxygenConflict}
        clearCart={clearCart}
        isProcessing={false}
      />
    );

    expect(screen.getByTestId('redvault-review')).toBeTruthy();
    expect(screen.queryByTestId('location-overlays')).toBeNull();
    expect(screen.getByTestId('payment-overlays')).toBeTruthy();
    expect(mockRedvaultProps).toHaveBeenCalledWith({
      input: redvaultReview,
      onClose: closeRedvaultReview,
    });
    expect(mockLocationProps).not.toHaveBeenCalled();
    expect(mockPaymentProps).toHaveBeenCalledWith(
      expect.objectContaining({
        crypto,
        oxygenConflict,
        clearCart,
        colors,
        isProcessing: false,
      })
    );
  });
});

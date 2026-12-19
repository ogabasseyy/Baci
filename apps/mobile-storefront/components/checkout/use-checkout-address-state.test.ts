import { jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { useCheckoutAddressState } from './use-checkout-address-state';

let mockFocused = false;
jest.mock('expo-router/react-navigation', () => ({
  useIsFocused: () => mockFocused,
}));
const mockStart = jest.fn(async () => undefined);
const mockProgress = jest.fn();
jest.mock('@/services/analytics-core', () => ({
  trackEvent: (...args: unknown[]) => mockProgress(...args),
}));
const mockShipping = jest.fn((_props: unknown) => ({
  setCommittedAddress: jest.fn(),
  shipping: true,
}));
const mockSetIsContactCollapsed = jest.fn();

jest.mock('@/services/tiktok-checkout-route-tracking', () => ({
  trackCheckoutRouteStarted: () => mockStart(),
}));
jest.mock('@/components/checkout/use-checkout-shipping', () => ({
  useCheckoutShipping: (props: unknown) => mockShipping(props),
}));
jest.mock('./use-checkout-saved-addresses', () => ({
  useCheckoutSavedAddresses: () => ({
    selectedSavedAddressId: null,
    setIsContactCollapsed: mockSetIsContactCollapsed,
    openNewAddressEditor: jest.fn(),
  }),
}));

const baseProps = {
  customer: null,
  isAuthenticated: false,
  items: [],
  subtotal: 0,
  user: null,
};

it('passes the analytics opt-out to shipping', () => {
  renderHook(() =>
    useCheckoutAddressState({ ...baseProps, analyticsEnabled: false })
  );
  expect(mockShipping).toHaveBeenLastCalledWith(
    expect.objectContaining({ analyticsEnabled: false })
  );
});

it('settles a guest email and reopens contact when it is edited', () => {
  mockSetIsContactCollapsed.mockClear();
  const { result } = renderHook(() => useCheckoutAddressState(baseProps));

  act(() => {
    result.current.form.setValue('email', 'guest@example.com');
    result.current.form.setValue('firstName', 'Ada');
    result.current.form.setValue('lastName', 'Lovelace');
    result.current.form.setValue('phone', '08012345678');
    result.current.settleContactEmail();
  });

  expect(result.current.hasContactIdentity).toBe(true);

  act(() => result.current.form.setValue('email', 'new@example.com'));
  expect(result.current.hasContactIdentity).toBe(false);
});

it('treats prefilled contact with display formatting as settled', () => {
  const user = {
    id: 'user-2',
    email: 'bassey@example.com',
    user_metadata: {
      first_name: 'Bassey',
      last_name: 'John',
      phone: '+2349169449282',
    },
  } as never;
  const { result } = renderHook(() =>
    useCheckoutAddressState({ ...baseProps, isAuthenticated: true, user })
  );

  act(() => {
    result.current.form.setValue('phone', '+234 9169449282');
  });

  expect(result.current.hasContactIdentity).toBe(true);
});

it('treats the same subscriber line with different prefixes as settled', () => {
  const user = {
    id: 'user-3',
    email: 'bassey@example.com',
    user_metadata: {
      first_name: 'Bassey',
      last_name: 'John',
      phone: '09169449282',
    },
  } as never;
  const { result } = renderHook(() =>
    useCheckoutAddressState({ ...baseProps, isAuthenticated: true, user })
  );

  act(() => {
    result.current.form.setValue('phone', '+234 9169449282');
  });

  expect(result.current.hasContactIdentity).toBe(true);
});

it('hydrates authenticated initial identity into the form', () => {
  const user = {
    id: 'user-1',
    email: 'ada@example.com',
    user_metadata: {
      first_name: 'Ada',
      last_name: 'Lovelace',
      phone: '08012345678',
    },
  } as never;
  const { result } = renderHook(() =>
    useCheckoutAddressState({ ...baseProps, isAuthenticated: true, user })
  );

  expect(result.current.form.getValues('email')).toBe('ada@example.com');
});

it('ignores prefetch, starts once on focus and reports contact readiness once', () => {
  mockFocused = false;
  const props = { ...baseProps, items: [{ id: 'line' } as never] };
  const { result, rerender } = renderHook(() => useCheckoutAddressState(props));
  expect(mockStart).not.toHaveBeenCalled();
  mockFocused = true;
  rerender({});
  act(() => {
    result.current.form.setValue('email', 'guest@example.com');
    result.current.form.setValue('firstName', 'Ada');
    result.current.form.setValue('lastName', 'Lovelace');
    result.current.form.setValue('phone', '08012345678');
    result.current.settleContactEmail();
  });
  mockFocused = false;
  rerender({});
  mockFocused = true;
  rerender({});
  expect(mockStart).toHaveBeenCalledTimes(1);
  expect(mockProgress).toHaveBeenCalledTimes(1);
  expect(mockProgress).toHaveBeenCalledWith(
    'checkout_progress',
    expect.objectContaining({ checkout_step: 'contact_ready' })
  );
});

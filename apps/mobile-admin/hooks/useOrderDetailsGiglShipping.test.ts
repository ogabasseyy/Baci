// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type HookInput = Parameters<typeof useOrderDetailsGiglShipping>[0];
const buildMerchant = (overrides: Partial<HookInput['merchant']> = {}) =>
  ({ user_id: 'owner-1', ...overrides }) as unknown as HookInput['merchant'];
type HookOrder = NonNullable<HookInput['order']>;
const baseOrder = { id: 'order-1' } as HookOrder;
const buildOrder = (overrides: Partial<HookOrder> = {}): HookOrder => ({
  ...baseOrder,
  ...overrides,
});

const shippingHook = vi.hoisted(() => vi.fn());
const prefetchHook = vi.hoisted(() => vi.fn(() => 'preview-scope'));
const savedPreviewHook = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/orders/useOrderGiglShipping', () => ({
  useOrderGiglShipping: shippingHook,
}));
vi.mock('@/hooks/orders/useOrderGiglPreviewPrefetch', () => ({
  useOrderGiglPreviewPrefetch: prefetchHook,
}));
const savedAddressHook = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/orders/useGiglSavedDeliveryAddress', () => ({
  useGiglSavedDeliveryAddress: savedAddressHook,
}));
vi.mock('@/hooks/orders/useGiglSavedAddressPreview', () => ({
  useGiglSavedAddressPreview: savedPreviewHook,
}));

import { useOrderDetailsGiglShipping } from './useOrderDetailsGiglShipping';

describe('useOrderDetailsGiglShipping', () => {
  beforeEach(() => {
    savedAddressHook
      .mockReset()
      .mockReturnValue({ address: undefined, isLoading: false });
    savedPreviewHook.mockReset().mockReturnValue(undefined);
  });
  it('only enables the owner wallet flow during the shipment method step', () => {
    shippingHook.mockReturnValue({ quote: null });
    const order = {
      id: 'order-1',
      selected_quote_id: null,
      shipping_provider: null,
      shipping_funding_source: null,
    } as never;

    const { result } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant(),
        order,
        pendingShipmentMode: 'provider',
        providerLabel: null,
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );

    expect(shippingHook).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, orderId: 'order-1' })
    );
    expect(result.current.isMerchantOwner).toBe(true);
  });

  it('uses the imported street before deciding whether to look up a saved address', () => {
    shippingHook.mockReturnValue({ quote: null });
    renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant({ id: 'merchant-1' }),
        order: buildOrder({
          merchant_id: 'merchant-1',
          customer_id: 'customer-1',
          customer_phone: '08012345678',
          shipping_address: {
            address_line1: 'Example Road',
            city: 'Ikeja',
            state: 'Lagos',
          },
        }),
        pendingShipmentMode: 'provider',
        providerLabel: null,
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );
    expect(shippingHook).toHaveBeenCalledWith(
      expect.objectContaining({
        initialAddress: {
          address: 'Example Road',
          city: 'Ikeja',
          state: 'Lagos',
          phone: '08012345678',
        },
      })
    );
    expect(savedAddressHook).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false })
    );
  });

  it('keeps manual entry available and explains when the saved address lookup fails', () => {
    savedAddressHook.mockReturnValue({ hasError: true, isLoading: false });
    shippingHook.mockReturnValue({
      quote: null,
      state: 'missing_address',
      missingFields: ['address'],
      addressDraft: {},
    });
    const { result } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant({ id: 'merchant-1' }),
        order: buildOrder({
          merchant_id: 'merchant-1',
          shipping_status: 'processing',
        }),
        pendingShipmentMode: 'provider',
        providerLabel: null,
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );

    expect(result.current.giglShipping).toMatchObject({
      error: expect.stringMatching(/Could not load the saved address/),
      missingFields: ['address'],
    });
  });

  it.each([
    ['08012345678', true],
    ['+1 2025550100', false],
  ])('requires a local phone to auto-price a saved address with only state evidence (%s)', (phone, autoPrice) => {
    const address = {
      address: 'Example Road',
      city: 'Ikeja',
      state: 'Lagos',
      phone,
    };
    savedAddressHook.mockReturnValue({ address, countryNeedsReview: true });
    shippingHook.mockReturnValue({
      addressDraft: { phone },
      beginAddressEdit: vi.fn(),
      quote: null,
      selectAddressPlace: vi.fn(),
    });
    const { result } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant({ id: 'merchant-1' }),
        order: buildOrder({
          merchant_id: 'merchant-1',
          shipping_status: 'processing',
          customer_phone: '08099999999',
        }),
        pendingShipmentMode: 'provider',
        providerLabel: null,
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );
    expect(savedPreviewHook).toHaveBeenLastCalledWith(
      expect.objectContaining({
        receiver: autoPrice ? address : undefined,
      })
    );
    expect(result.current.giglShipping?.useSavedAddress).toBeTypeOf('function');
  });

  it('shows a refresh failure when the previous saved quote has expired', () => {
    savedAddressHook.mockReturnValue({
      address: { address: 'Example Road', city: 'Ikeja', state: 'Lagos' },
    });
    savedPreviewHook.mockReturnValue({ quote: undefined, refreshFailed: true });
    shippingHook.mockReturnValue({
      quote: null,
      addressDraft: { phone: '08012345678' },
    });
    const { result } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant({ id: 'merchant-1' }),
        order: buildOrder({
          merchant_id: 'merchant-1',
          shipping_status: 'processing',
          customer_phone: '08012345678',
        }),
        pendingShipmentMode: 'provider',
        providerLabel: null,
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );
    expect(result.current.giglShipping?.error).toBe(
      'Could not refresh the GIG price.'
    );
  });

  it('waits for saved address and price before offering manual entry', () => {
    const savedAddress = {
      address: '12 Example Road',
      city: 'Port Harcourt',
      state: 'Rivers',
    };
    const shipping = {
      quote: null,
      state: 'missing_address',
      missingFields: ['address'],
      addressDraft: { phone: '08012345678' },
      beginAddressEdit: vi.fn(),
      selectAddressPlace: vi.fn(),
      saveAddressAndRequestQuote: vi.fn(),
    };
    shippingHook.mockReturnValue(shipping);
    savedAddressHook.mockReturnValueOnce({
      address: undefined,
      isLoading: true,
    });
    const order = buildOrder({
      merchant_id: 'merchant-1',
      customer_id: 'customer-1',
      customer_phone: '08012345678',
      shipping_status: 'processing',
    });

    const { result, rerender } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant({ id: 'merchant-1' }),
        order,
        pendingShipmentMode: 'provider',
        providerLabel: null,
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );
    expect(result.current.giglShipping).toMatchObject({
      state: 'loading',
      missingFields: [],
      beginAddressEdit: shipping.beginAddressEdit,
      waitingForSavedAddress: true,
    });

    savedAddressHook.mockReturnValueOnce({
      address: savedAddress,
      isLoading: false,
    });
    savedPreviewHook.mockReturnValueOnce({ quote: undefined, isLoading: true });
    rerender();
    expect(result.current.giglShipping).toMatchObject({
      state: 'loading',
      addressDraft: { ...savedAddress, phone: '08012345678' },
      missingFields: [],
    });
    expect(result.current.giglShipping?.confirmSavedAddress).toBeUndefined();

    const quote = { id: 'preview-1', price: 5000 };
    savedAddressHook.mockReturnValueOnce({
      address: savedAddress,
      isLoading: false,
    });
    savedPreviewHook.mockReturnValueOnce({ quote, isLoading: false });
    rerender();
    expect(result.current.giglShipping?.quote).toBe(quote);
    expect(result.current.giglShipping?.confirmSavedAddress).toBeTypeOf(
      'function'
    );
    expect(shipping.selectAddressPlace).not.toHaveBeenCalled();
    expect(shipping.saveAddressAndRequestQuote).not.toHaveBeenCalled();
  });

  it('tracks isSavingAddress while confirmSavedAddress and manual saveAddressAndRequestQuote await quote save', async () => {
    let resolveSave!: () => void;
    const savedAddress = {
      address: '12 Example Road',
      city: 'Port Harcourt',
      state: 'Rivers',
      country: 'Nigeria',
      countryCode: 'NG',
      phone: '08020000000',
    };
    const saveAddressAndRequestQuote = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );
    savedAddressHook.mockReturnValue({
      address: savedAddress,
      isLoading: false,
    });
    savedPreviewHook.mockReturnValue({
      quote: { id: 'preview-1', price: 5000 },
      isLoading: false,
    });
    shippingHook.mockReturnValue({
      addressDraft: {},
      missingFields: [],
      beginAddressEdit: vi.fn(),
      saveAddressAndRequestQuote,
      selectAddressPlace: vi.fn(),
    });

    const { result } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant(),
        order: buildOrder({
          shipping_status: 'processing',
          customer_id: 'cust-1',
        }),
        pendingShipmentMode: 'provider',
        providerLabel: null,
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );

    expect(result.current.giglShipping?.isSavingAddress).toBe(false);
    const confirmSavedAddress =
      result.current.giglShipping?.confirmSavedAddress;
    if (!confirmSavedAddress) throw new Error('Expected confirmSavedAddress');
    let pending: Promise<unknown> | undefined;
    await act(async () => {
      pending = confirmSavedAddress();
    });
    expect(result.current.giglShipping?.isSavingAddress).toBe(true);
    await act(async () => {
      resolveSave();
      await pending;
    });
    expect(result.current.giglShipping?.isSavingAddress).toBe(false);

    const saveManualAddress =
      result.current.giglShipping?.saveAddressAndRequestQuote;
    if (!saveManualAddress)
      throw new Error('Expected saveAddressAndRequestQuote');
    let pendingManual: Promise<unknown> | undefined;
    await act(async () => {
      pendingManual = saveManualAddress();
    });
    expect(result.current.giglShipping?.isSavingAddress).toBe(true);
    await act(async () => {
      resolveSave();
      await pendingManual;
    });
    expect(result.current.giglShipping?.isSavingAddress).toBe(false);
  });

  it('shows the read-only saved-address price even when Self Fulfill is selected', () => {
    const quote = { id: 'preview-1', price: 5000 };
    const saveAddressAndRequestQuote = vi.fn();
    const selectAddressPlace = vi.fn();
    const savedAddress = {
      address: '12 Example Road',
      city: 'Port Harcourt',
      state: 'Rivers',
      phone: '08020000000',
    };
    savedAddressHook.mockReturnValueOnce({
      address: savedAddress,
      isLoading: false,
    });
    savedPreviewHook.mockReturnValueOnce({ quote });
    shippingHook.mockReturnValue({
      quote: null,
      error: 'Could not load the current GIG quote.',
      missingFields: ['address'],
      addressDraft: { phone: '08012345678' },
      beginAddressEdit: undefined,
      saveAddressAndRequestQuote,
      selectAddressPlace,
    });

    const { result } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant({ id: 'merchant-1' }),
        order: buildOrder({
          merchant_id: 'merchant-1',
          customer_id: 'customer-1',
          customer_phone: '08012345678',
        }),
        pendingShipmentMode: 'self_fulfillment',
        providerLabel: 'Dispatch Rider',
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );

    expect(result.current.giglShipping).toMatchObject({
      quote,
      error: 'Could not load the current GIG quote.',
      addressDraft: savedAddress,
      missingFields: [],
      showsSavedAddressPreview: true,
    });
    expect(result.current.giglShipping?.confirmSavedAddress).toBeUndefined();
    expect(selectAddressPlace).not.toHaveBeenCalled();
    expect(saveAddressAndRequestQuote).not.toHaveBeenCalled();
  });

  it('prefills the saved address for review and keeps the quote action separate', () => {
    const beginAddressEdit = vi.fn();
    const selectAddressPlace = vi.fn();
    const saveAddressAndRequestQuote = vi.fn();
    const savedAddress = {
      address: '12 Example Road',
      city: 'Port Harcourt',
      state: 'Rivers',
    };
    savedAddressHook.mockReturnValueOnce({
      address: savedAddress,
      isLoading: false,
    });
    shippingHook.mockReturnValue({
      quote: null,
      missingFields: ['address'],
      beginAddressEdit,
      selectAddressPlace,
      saveAddressAndRequestQuote,
    });
    const { result } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant({ id: 'merchant-1' }),
        order: buildOrder({
          merchant_id: 'merchant-1',
          customer_id: 'customer-1',
        }),
        pendingShipmentMode: 'provider',
        providerLabel: 'Dispatch Rider',
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );

    expect(savedAddressHook).toHaveBeenLastCalledWith(
      expect.objectContaining({
        enabled: true,
        merchantId: 'merchant-1',
        customerId: 'customer-1',
      })
    );
    expect(result.current.effectiveProviderLabel).toBe('GIG Logistics');
    result.current.giglShipping?.useSavedAddress?.();
    expect(beginAddressEdit).toHaveBeenCalledOnce();
    expect(selectAddressPlace).toHaveBeenCalledWith(savedAddress);
    expect(saveAddressAndRequestQuote).not.toHaveBeenCalled();
  });

  it('hides the wallet flow from non-owner staff', () => {
    shippingHook.mockReturnValue({ quote: { id: 'q' } });
    const { result } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant(),
        order: buildOrder(),
        pendingShipmentMode: 'provider',
        providerLabel: null,
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'staff-1',
      })
    );

    expect(result.current.isMerchantOwner).toBe(false);
    expect(result.current.giglShipping).toBeUndefined();
    expect(shippingHook).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: false, preview: false })
    );
  });

  it('requests a non-mutating preview while Self Fulfill remains selected', () => {
    shippingHook.mockReturnValue({ quote: null });
    const order = {
      id: 'order-1',
      selected_quote_id: null,
      shipping_provider: null,
      shipping_funding_source: null,
    } as never;

    const { result } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant(),
        order,
        pendingShipmentMode: 'self_fulfillment',
        providerLabel: null,
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );

    expect(shippingHook).toHaveBeenLastCalledWith(
      expect.objectContaining({
        enabled: true,
        orderId: 'order-1',
        preview: true,
      })
    );
    expect(result.current.giglShipping).toMatchObject({ quote: null });
  });

  it('keeps a precomputed quote available immediately while Self Fulfill is selected', () => {
    const precomputedQuote = { id: 'precomputed-quote' };
    shippingHook.mockReturnValue({ quote: precomputedQuote });

    const { result } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant(),
        order: buildOrder(),
        pendingShipmentMode: 'self_fulfillment',
        providerLabel: null,
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );

    expect(result.current.giglShipping?.quote).toBe(precomputedQuote);
    expect(shippingHook).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true, preview: true })
    );
  });

  it('starts the quote request after provider fulfillment is selected', () => {
    shippingHook.mockReturnValue({ quote: null });
    const order = buildOrder();
    type ShipmentModeProps = {
      pendingShipmentMode: 'provider' | 'self_fulfillment';
    };
    const { rerender } = renderHook(
      ({ pendingShipmentMode }: ShipmentModeProps) =>
        useOrderDetailsGiglShipping({
          giglEligible: true,
          merchant: buildMerchant(),
          order,
          pendingShipmentMode,
          providerLabel: null,
          shipmentFlowStep: 'method',
          showShipmentFlow: true,
          userId: 'owner-1',
        }),
      {
        initialProps: {
          pendingShipmentMode: 'self_fulfillment',
        } as ShipmentModeProps,
      }
    );

    expect(shippingHook).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true, preview: true })
    );
    rerender({ pendingShipmentMode: 'provider' });
    expect(shippingHook).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true, preview: false })
    );
  });

  it('returns undefined when a saved non-wallet provider quote is bookable', () => {
    shippingHook.mockReturnValue({ quote: null, wallet: { canBook: false } });
    const { result } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant(),
        order: buildOrder({
          id: 'order-1',
          selected_quote_id: 'quote-topship',
          shipping_provider: 'TOPSHIP',
          shipping_funding_source: 'customer_checkout',
        }),
        pendingShipmentMode: 'provider',
        providerLabel: 'Topship',
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );

    expect(result.current.providerBookingAvailable).toBe(true);
    expect(result.current.giglShipping).toBeUndefined();
    expect(shippingHook).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: false })
    );
  });

  it('keeps the wallet flow for a saved merchant-wallet GIGL quote', () => {
    shippingHook.mockReturnValue({
      quote: { id: 'q1' },
      wallet: { canBook: true },
    });
    const { result } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant(),
        order: buildOrder({
          id: 'order-1',
          selected_quote_id: 'quote-gigl',
          shipping_provider: 'GIGL',
          shipping_funding_source: 'merchant_wallet',
        }),
        pendingShipmentMode: 'provider',
        providerLabel: 'GIG Logistics',
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );

    expect(result.current.providerBookingAvailable).toBe(true);
    expect(result.current.giglShipping).toMatchObject({
      quote: { id: 'q1' },
      wallet: { canBook: true },
    });
    expect(shippingHook).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true, preview: false })
    );
  });

  it('bugfix: opens the wallet/Baci-pays panel for a paid Credit Direct order with a saved checkout quote and no funding source', () => {
    shippingHook.mockReturnValue({
      quote: { id: 'q1' },
      wallet: { canBook: true, paidByBaci: true },
    });
    const { result } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant(),
        order: buildOrder({
          id: '0e3036b3-0e2f-4f6f-a8a6-dd5c22853bd8',
          payment_method: 'credit_direct',
          payment_status: 'paid',
          selected_quote_id: '29048802-checkout-quote',
          shipment_id: null,
          shipping_funding_source: null,
          shipping_provider: 'GIGL',
          tracking_number: null,
        }),
        pendingShipmentMode: 'provider',
        providerLabel: 'GIG Logistics',
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );

    expect(result.current.providerBookingAvailable).toBe(false);
    expect(result.current.giglShipping).toMatchObject({
      wallet: { paidByBaci: true },
    });
    expect(shippingHook).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true, preview: false })
    );
  });

  it('suppresses saved-address preview while the stored order still carries an explicit foreign country', () => {
    const address = {
      address: 'Example Road',
      city: 'Ikeja',
      state: 'Lagos',
      country: 'Nigeria',
      countryCode: 'NG',
    };
    savedAddressHook.mockReturnValue({ address, countryNeedsReview: false });
    shippingHook.mockReturnValue({
      addressDraft: { phone: '08012345678' },
      beginAddressEdit: vi.fn(),
      quote: null,
      selectAddressPlace: vi.fn(),
    });
    const { result } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant({ id: 'merchant-1' }),
        order: buildOrder({
          merchant_id: 'merchant-1',
          shipping_status: 'processing',
          customer_phone: '08012345678',
          shipping_address: {
            country: 'United Kingdom',
            countryCode: 'GB',
          } as HookOrder['shipping_address'],
        }),
        pendingShipmentMode: 'provider',
        providerLabel: null,
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );

    expect(savedPreviewHook).toHaveBeenLastCalledWith(
      expect.objectContaining({ receiver: undefined })
    );
    expect(result.current.giglShipping?.useSavedAddress).toBeTypeOf('function');
  });

  it('does not let buyer customer_phone satisfy countryNeedsReview auto-preview when saved address omits phone', () => {
    const address = {
      address: 'Example Road',
      city: 'Ikeja',
      state: 'Lagos',
    };
    savedAddressHook.mockReturnValue({ address, countryNeedsReview: true });
    shippingHook.mockReturnValue({
      addressDraft: { phone: '08012345678' },
      beginAddressEdit: vi.fn(),
      quote: null,
      selectAddressPlace: vi.fn(),
    });
    const { result } = renderHook(() =>
      useOrderDetailsGiglShipping({
        giglEligible: true,
        merchant: buildMerchant({ id: 'merchant-1' }),
        order: buildOrder({
          merchant_id: 'merchant-1',
          shipping_status: 'processing',
          customer_phone: '08012345678',
          shipping_address: null,
        }),
        pendingShipmentMode: 'provider',
        providerLabel: null,
        shipmentFlowStep: 'method',
        showShipmentFlow: true,
        userId: 'owner-1',
      })
    );

    expect(savedPreviewHook).toHaveBeenLastCalledWith(
      expect.objectContaining({ receiver: undefined })
    );
    expect(result.current.giglShipping?.useSavedAddress).toBeTypeOf('function');
  });
});

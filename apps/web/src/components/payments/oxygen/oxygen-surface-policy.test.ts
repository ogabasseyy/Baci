import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveOxygenDialogSurfaces } from './oxygen-surface-policy';

const originalLocation = window.location;

describe('resolveOxygenDialogSurfaces', () => {
  afterEach(() => {
    Object.defineProperty(window, 'location', {
      value: originalLocation,
      configurable: true,
      writable: true,
    });
    window.history.replaceState({}, '', '/');
  });

  it('allows inline selfie and payment when not embedded', () => {
    const setPaymentUrl = vi.fn();
    const onOpenSelfie = vi.fn();
    const onRegisterSelfieRenewal = vi.fn(() => () => undefined);
    const surfaces = resolveOxygenDialogSurfaces({
      embedded: false,
      orderId: 'order-1',
      hostedOrigins: [],
      selfieOrigins: ['https://selfie.example.com'],
      paymentUrl: null,
      setPaymentUrl,
      onOpenSelfie,
      onRegisterSelfieRenewal,
    });

    expect(surfaces.openPayment).toBe(setPaymentUrl);
    expect(surfaces.registerSelfieRenewal).toBe(onRegisterSelfieRenewal);
    surfaces.openSelfie?.('https://selfie.example.com/step', 'wf-1');
    expect(onOpenSelfie).toHaveBeenCalledWith(
      'https://selfie.example.com/step',
      'wf-1'
    );
  });

  it('falls back to document navigation and external selfie on non-Oxygen storefront pages when embedded', () => {
    const assign = vi.fn();
    Object.defineProperty(window, 'location', {
      value: {
        ...originalLocation,
        pathname: '/ogabassey/products/iphone',
        search: '',
        assign,
      },
      configurable: true,
      writable: true,
    });
    const setPaymentUrl = vi.fn();
    const surfaces = resolveOxygenDialogSurfaces({
      embedded: true,
      orderId: 'order-1',
      hostedOrigins: ['https://pay.example.com'],
      selfieOrigins: ['https://selfie.example.com'],
      paymentUrl: null,
      setPaymentUrl,
      onOpenSelfie: vi.fn(),
      onRegisterSelfieRenewal: vi.fn(() => () => undefined),
    });

    expect(surfaces.openSelfie).toBeNull();
    expect(surfaces.registerSelfieRenewal).toBeNull();
    expect(surfaces.openPayment).not.toBe(setPaymentUrl);
    surfaces.openPayment('https://pay.example.com/tx');
    expect(assign).toHaveBeenCalledWith('/payments/oxygen/order-1');
  });

  it('allows inline payment and selfie in embedded mode on an authorized Oxygen payment surface', () => {
    window.history.replaceState(
      {},
      '',
      '/payments/oxygen/00000000-0000-4000-8000-000000000001'
    );
    const setPaymentUrl = vi.fn();
    const onOpenSelfie = vi.fn();
    const onRegisterSelfieRenewal = vi.fn(() => () => undefined);
    const surfaces = resolveOxygenDialogSurfaces({
      embedded: true,
      orderId: '00000000-0000-4000-8000-000000000001',
      hostedOrigins: ['https://pay.example.com'],
      selfieOrigins: ['https://selfie.example.com'],
      paymentUrl: null,
      setPaymentUrl,
      onOpenSelfie,
      onRegisterSelfieRenewal,
    });

    expect(surfaces.openPayment).toBe(setPaymentUrl);
    expect(surfaces.registerSelfieRenewal).toBe(onRegisterSelfieRenewal);
    surfaces.openSelfie?.('https://selfie.example.com/step', 'wf-2');
    expect(onOpenSelfie).toHaveBeenCalledWith(
      'https://selfie.example.com/step',
      'wf-2'
    );
  });
});

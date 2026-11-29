import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useContext } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  OxygenOrderConfirmationContext,
  OxygenPaymentSurfaceContext,
  OxygenSelfieSurfaceContext,
} from './OxygenPaymentSurfaceContext';

const capture = vi.hoisted(() => vi.fn());
vi.mock('@/lib/posthog/capture-client-event', () => ({
  captureClientEvent: capture,
}));
vi.mock('./OxygenProviderFlow', () => ({
  OxygenProviderFlow: () => {
    const openPayment = useContext(OxygenPaymentSurfaceContext);
    const openSelfie = useContext(OxygenSelfieSurfaceContext);
    const confirmOrder = useContext(OxygenOrderConfirmationContext);
    return (
      <div>
        <button
          type="button"
          onClick={() =>
            openPayment?.(
              'https://payment.hydrogenpay.com/?transactionId=synthetic'
            )
          }
        >
          Open saved payment
        </button>
        {openSelfie ? (
          <button
            type="button"
            onClick={() =>
              openSelfie(
                'https://staging.d1l1k5yxed9cvn.amplifyapp.com/?token=synthetic'
              )
            }
          >
            Open saved selfie
          </button>
        ) : (
          <span>External selfie required</span>
        )}
        <button type="button" onClick={() => confirmOrder?.()}>
          Confirm Oxygen order
        </button>
      </div>
    );
  },
}));

import { OxygenApplicationDialog } from './OxygenApplicationDialog';

const originalLocation = window.location;

beforeEach(() => {
  capture.mockClear();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});

afterEach(() => {
  Object.defineProperty(window, 'location', {
    value: originalLocation,
    configurable: true,
    writable: true,
  });
  window.history.replaceState({}, '', '/');
});

it('falls back to document handoffs in embedded mode when on a non-Oxygen storefront page', () => {
  const assign = vi.fn();
  Object.defineProperty(window, 'location', {
    value: {
      ...originalLocation,
      pathname: '/ogabassey/products/iphone-15',
      search: '',
      assign,
    },
    configurable: true,
    writable: true,
  });

  render(
    <OxygenApplicationDialog
      embedded
      orderId="order-1"
      hostedOrigins={['https://payment.hydrogenpay.com']}
      selfieOrigins={['https://staging.d1l1k5yxed9cvn.amplifyapp.com']}
    />
  );

  expect(screen.getByText('External selfie required')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Open saved payment' }));
  expect(assign).toHaveBeenCalledWith('/payments/oxygen/order-1');
  expect(screen.queryByTitle('Oxygen secure payment')).toBeNull();
});

it('keeps payment/selfie inline on an Oxygen payment surface and invokes onCompleted', async () => {
  window.history.replaceState(
    {},
    '',
    '/payments/oxygen/00000000-0000-4000-8000-000000000001'
  );
  const onCompleted = vi.fn();
  render(
    <OxygenApplicationDialog
      embedded
      orderId="00000000-0000-4000-8000-000000000001"
      hostedOrigins={['https://payment.hydrogenpay.com']}
      selfieOrigins={['https://staging.d1l1k5yxed9cvn.amplifyapp.com']}
      onCompleted={onCompleted}
    />
  );

  fireEvent.click(screen.getByRole('button', { name: 'Open saved payment' }));
  await waitFor(() =>
    expect(screen.getByTitle('Oxygen secure payment')).toBeInTheDocument()
  );
  fireEvent.click(screen.getByRole('button', { name: 'Back to payment plan' }));

  fireEvent.click(screen.getByRole('button', { name: 'Open saved selfie' }));
  expect(screen.getByTitle('Oxygen selfie verification')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Back to application' }));

  fireEvent.click(screen.getByRole('button', { name: 'Confirm Oxygen order' }));
  expect(onCompleted).toHaveBeenCalledTimes(1);
});

it('preserves an inherited OxygenOrderConfirmationContext handler when onCompleted is omitted', () => {
  const inheritedConfirm = vi.fn();
  render(
    <OxygenOrderConfirmationContext.Provider value={inheritedConfirm}>
      <OxygenApplicationDialog orderId="order-1" />
    </OxygenOrderConfirmationContext.Provider>
  );

  fireEvent.click(screen.getByRole('button', { name: 'Confirm Oxygen order' }));
  expect(inheritedConfirm).toHaveBeenCalledTimes(1);
});

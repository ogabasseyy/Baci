import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useContext } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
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
        <button
          type="button"
          onClick={() =>
            openSelfie?.(
              'https://staging.d1l1k5yxed9cvn.amplifyapp.com/?token=synthetic'
            )
          }
        >
          Open saved selfie
        </button>
        <button type="button" onClick={() => confirmOrder?.()}>
          Confirm Oxygen order
        </button>
      </div>
    );
  },
}));

import { OxygenApplicationDialog } from './OxygenApplicationDialog';

beforeEach(() => {
  capture.mockClear();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});

it('keeps payment/selfie inline and invokes onCompleted in embedded mode when origins are provided', async () => {
  const onCompleted = vi.fn();
  render(
    <OxygenApplicationDialog
      embedded
      orderId="order-1"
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

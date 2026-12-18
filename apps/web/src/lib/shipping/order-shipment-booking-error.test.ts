import { describe, expect, it } from 'vitest';
import {
  isPartnerInvoiceShippingHold,
  OrderShipmentBookingError,
} from './order-shipment-booking-error';

describe('OrderShipmentBookingError', () => {
  it('retains booking status and stable error code', () => {
    const error = new OrderShipmentBookingError('failed', 409, 'BOOKING_BUSY');

    expect(error).toMatchObject({
      message: 'failed',
      name: 'OrderShipmentBookingError',
      status: 409,
      code: 'BOOKING_BUSY',
    });
  });
});

it.each([
  'message',
  'details',
  'hint',
])('recognizes the invoice hold in %s only for check violations', (field) => {
  const error = {
    code: '23514',
    [field]: 'partner_invoice_payment_required_for_shipping',
  };
  expect(isPartnerInvoiceShippingHold(error)).toBe(true);
  expect(isPartnerInvoiceShippingHold({ ...error, code: '23505' })).toBe(false);
});

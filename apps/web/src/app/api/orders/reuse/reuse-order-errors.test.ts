import { expect, it } from 'vitest';
import {
  getSafeReuseOrderErrorMessage,
  isExpectedReuseOrderError,
  mapReuseOrderError,
} from './reuse-order-errors';

it('maps the Oxygen fence and keeps unexpected errors sanitized in diagnostics', () => {
  expect(
    mapReuseOrderError({ message: 'oxygen_payment_in_progress' })
  ).toMatchObject({ status: 409, code: 'oxygen_payment_in_progress' });
  expect(
    isExpectedReuseOrderError({ message: 'oxygen_payment_in_progress' })
  ).toBe(true);
  expect(isExpectedReuseOrderError({ message: 'unexpected' })).toBe(false);
  expect(
    getSafeReuseOrderErrorMessage({
      message: 'failure https://example.test/secret',
    })
  ).toBe('failure [url]');
});

it('tells the customer to resolve a previous payment before entering Oxygen', () => {
  const error = { message: 'oxygen_previous_payment_unresolved' };
  expect(mapReuseOrderError(error)).toMatchObject({
    status: 409,
    code: 'oxygen_previous_payment_unresolved',
  });
  expect(isExpectedReuseOrderError(error)).toBe(true);
});

it('maps Pay on Delivery catalog policy rejections to 400 expected errors', () => {
  const error = { message: 'pod_cart_item_ineligible' };
  expect(mapReuseOrderError(error)).toMatchObject({
    status: 400,
    code: 'POD_CART_ITEM_INELIGIBLE',
  });
  expect(isExpectedReuseOrderError(error)).toBe(true);
});

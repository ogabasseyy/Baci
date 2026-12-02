import { describe, expect, it } from 'vitest';
import {
  mapPayOnDeliveryManagementRpcError,
  mapPayOnDeliveryOrderError,
} from './pay-on-delivery-errors';

describe('pay-on-delivery-errors', () => {
  it('maps known SQL order rejection errors to 400 with stable reason codes', () => {
    expect(
      mapPayOnDeliveryOrderError({ message: 'pay_on_delivery_disabled' })
    ).toMatchObject({
      status: 400,
      code: 'POD_DISABLED',
    });

    expect(
      mapPayOnDeliveryOrderError({ message: 'pod_cart_item_ineligible' })
    ).toMatchObject({
      status: 400,
      code: 'POD_CART_ITEM_INELIGIBLE',
    });

    expect(
      mapPayOnDeliveryOrderError({ message: 'pod_subtotal_above_maximum' })
    ).toMatchObject({
      status: 400,
      code: 'POD_PRODUCT_SUBTOTAL_ABOVE_MAXIMUM',
    });

    expect(
      mapPayOnDeliveryOrderError({ message: 'unrelated_error' })
    ).toBeNull();
  });

  it('maps management RPC errors to safe HTTP status codes', () => {
    expect(
      mapPayOnDeliveryManagementRpcError({
        code: '40001',
        message: 'pod_settings_version_conflict',
      })
    ).toMatchObject({ status: 409, code: 'POD_VERSION_CONFLICT' });

    expect(mapPayOnDeliveryManagementRpcError({ code: '23505' })).toMatchObject(
      { status: 409, code: 'POD_DUPLICATE_ACTIVE_RULE' }
    );

    expect(mapPayOnDeliveryManagementRpcError({ code: '42501' })).toMatchObject(
      { status: 403, code: 'POD_FORBIDDEN' }
    );

    expect(
      mapPayOnDeliveryManagementRpcError({ message: 'pod_rule_not_found' })
    ).toMatchObject({ status: 404, code: 'POD_RULE_NOT_FOUND' });
  });
});

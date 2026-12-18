import {
  type PayOnDeliveryReasonCode,
  payOnDeliveryReasonCopy,
} from '@baci/shared/contracts';
import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';

export interface MappedPayOnDeliveryError {
  status: number;
  code: string;
  error: string;
}

const ORDER_SQL_TO_REASON: Record<string, PayOnDeliveryReasonCode> = {
  pay_on_delivery_disabled: 'POD_DISABLED',
  pod_cart_item_ineligible: 'POD_CART_ITEM_INELIGIBLE',
  pod_subtotal_below_minimum: 'POD_PRODUCT_SUBTOTAL_BELOW_MINIMUM',
  pod_subtotal_above_maximum: 'POD_PRODUCT_SUBTOTAL_ABOVE_MAXIMUM',
  pod_currency_unsupported: 'POD_CURRENCY_UNSUPPORTED',
  pod_location_ineligible: 'POD_LOCATION_INELIGIBLE',
};

export const PAY_ON_DELIVERY_ORDER_SQL_ERRORS =
  Object.keys(ORDER_SQL_TO_REASON);

export function mapPayOnDeliveryOrderError(
  error: { message?: unknown; code?: unknown } | null | undefined
): MappedPayOnDeliveryError | null {
  const message =
    typeof error?.message === 'string' ? error.message.trim() : '';
  const reasonCode = ORDER_SQL_TO_REASON[message];
  if (!reasonCode) {
    return null;
  }

  return {
    status: 400,
    code: reasonCode,
    error: payOnDeliveryReasonCopy[reasonCode],
  };
}

export function createPayOnDeliveryOrderErrorResponse(
  error: { message?: unknown; code?: unknown } | null | undefined
): NextResponse | null {
  const mappedPodError = mapPayOnDeliveryOrderError(error);
  if (!mappedPodError) {
    return null;
  }
  logger.warn({
    message: 'Storefront order rejected by Pay on Delivery policy',
    code: mappedPodError.code,
    error,
  });
  return NextResponse.json(
    {
      error: mappedPodError.error,
      code: mappedPodError.code,
    },
    { status: mappedPodError.status }
  );
}

export function mapPayOnDeliveryManagementRpcError(
  error: { message?: unknown; code?: unknown } | null | undefined
): MappedPayOnDeliveryError {
  const message =
    typeof error?.message === 'string' ? error.message.trim() : '';
  const code = typeof error?.code === 'string' ? error.code.trim() : '';

  if (code === '42501' || message === 'pod_forbidden') {
    return {
      status: 403,
      code: 'POD_FORBIDDEN',
      error: 'You do not have permission to edit Pay on Delivery settings.',
    };
  }

  if (
    code === '40001' ||
    message === 'pod_settings_version_conflict' ||
    message === 'pod_rule_version_conflict'
  ) {
    return {
      status: 409,
      code: 'POD_VERSION_CONFLICT',
      error:
        'Pay on Delivery settings were updated in another session. Reload and try again.',
    };
  }

  if (code === 'P0002' || message === 'pod_rule_not_found') {
    return {
      status: 404,
      code: 'POD_RULE_NOT_FOUND',
      error: 'Pay on Delivery rule was not found.',
    };
  }

  if (code === '23505') {
    return {
      status: 409,
      code: 'POD_DUPLICATE_ACTIVE_RULE',
      error:
        'An active rule already exists for this target. Edit the existing rule instead.',
    };
  }

  if (
    code === '23514' ||
    message === 'pod_rule_target_invalid' ||
    message === 'pod_location_zone_mismatch' ||
    message === 'pod_invalid_location_mode' ||
    message === 'pod_invalid_locations'
  ) {
    return {
      status: 400,
      code: 'POD_RULE_INVALID',
      error:
        'The selected rule target, location, or subtotal bounds are invalid.',
    };
  }

  return {
    status: 500,
    code: 'POD_MANAGEMENT_FAILED',
    error: 'Unable to update Pay on Delivery settings right now.',
  };
}

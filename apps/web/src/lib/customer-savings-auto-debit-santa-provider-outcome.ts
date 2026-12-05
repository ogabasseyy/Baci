import type {
  ChargeAuthorizationResponse,
  PaystackResult,
} from '@/lib/paystack';

export function isDefinitiveSantaChargeOutcome(
  charge: PaystackResult<ChargeAuthorizationResponse> | null | undefined
) {
  if (!charge) return false;
  if (charge.success)
    return (
      charge.data?.status === 'success' || charge.data?.status === 'failed'
    );

  // These two client failures occur before the request is sent.
  if (charge.code === 'VALIDATION_ERROR' || charge.code === 'CONFIG_ERROR')
    return true;
  if (typeof charge.error !== 'string') return false;

  // Paystack documents these pre-charge rejections. HTTP status alone is
  // insufficient: a 400 may describe an already-used transaction reference.
  const message = charge.error.trim().toLowerCase();
  switch (charge.code) {
    case 'HTTP_400':
      return (
        message === 'authorization code is invalid' ||
        message === 'invalid authorization code'
      );
    case 'HTTP_401':
      return message === 'invalid key';
    case 'HTTP_403':
      return (
        message ===
        'this restricted key is not permitted to perform this action'
      );
    default:
      return false;
  }
}

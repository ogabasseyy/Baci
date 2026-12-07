import type { NextRequest } from 'next/server';
import {
  getChainConfirmationTime,
  type JuicywayCryptoChain,
  type JuicywayStablecoin,
} from '@/lib/juicyway';
import type { PayForMeGatewayResult } from './pay-for-me-context';

const PUBLIC_IPV4_REGEX =
  /^(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)$/;

function isPrivateOrReservedIpv4(ip: string): boolean {
  const octets = ip.split('.').map(Number);
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n))) {
    return true;
  }
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function resolvePublicClientIp(request: NextRequest): string | null {
  const candidates = [
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim(),
    request.headers.get('x-real-ip')?.trim(),
  ];
  for (const ip of candidates) {
    if (ip && PUBLIC_IPV4_REGEX.test(ip) && !isPrivateOrReservedIpv4(ip)) {
      return ip;
    }
  }
  return null;
}

export class PayForMeCryptoAddressPendingError extends Error {
  constructor() {
    super(
      'Crypto wallet address is taking longer than expected. Please try again or choose another payment method.'
    );
    this.name = 'PayForMeCryptoAddressPendingError';
  }
}

export class PayForMeCryptoSessionFailedError extends Error {
  readonly reference: string;
  readonly terminalStatus: 'failed' | 'abandoned' | 'reversed';

  constructor(
    reference: string,
    terminalStatus: 'failed' | 'abandoned' | 'reversed' = 'failed'
  ) {
    super(
      'That crypto payment session expired or failed. Please try again or choose another payment method.'
    );
    this.name = 'PayForMeCryptoSessionFailedError';
    this.reference = reference;
    this.terminalStatus = terminalStatus;
  }
}

const TERMINAL_JUICYWAY_STATUSES = new Set([
  'failed',
  'cancelled',
  'canceled',
  'expired',
  'reversed',
]);

export function resolveTerminalJuicywayStatus(
  status: string | undefined
): 'failed' | 'reversed' | null {
  if (typeof status !== 'string') return null;
  const normalized = status.trim().toLowerCase();
  if (!TERMINAL_JUICYWAY_STATUSES.has(normalized)) return null;
  return normalized === 'reversed' ? 'reversed' : 'failed';
}

export function buildJuicywayGatewayResult(params: {
  reference: string;
  platformFee: number;
  merchantAmount: number;
  sessionId: string;
  address: string;
  chain: JuicywayCryptoChain;
  cryptoCurrency: JuicywayStablecoin;
  amountMinor: number;
  expectedAmount: number;
  expectedCurrency: string;
  conversionRate?: number;
  qrcode?: string;
  paymentId?: string;
  addressPending?: boolean;
}): PayForMeGatewayResult {
  return {
    authorization_url: '',
    reference: params.reference,
    platformFee: params.platformFee,
    merchantAmount: params.merchantAmount,
    sessionId: params.sessionId,
    ...(params.addressPending ? { crypto_address_pending: true } : {}),
    crypto_payment: {
      address: params.address,
      chain: params.chain,
      currency: params.cryptoCurrency,
      amount: params.amountMinor,
      crypto_amount: (params.expectedAmount / 100).toFixed(2),
      expected_session_amount: params.expectedAmount,
      expected_session_currency: params.expectedCurrency,
      conversion_rate: params.conversionRate,
      confirmation_time: getChainConfirmationTime(params.chain),
      ...(params.qrcode ? { qrcode: params.qrcode } : {}),
      ...(params.paymentId !== undefined
        ? { payment_id: params.paymentId }
        : {}),
    },
  };
}

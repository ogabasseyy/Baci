import crypto from 'node:crypto';

export interface UnsubscribeTokenPayload {
  email: string;
  merchantId: string;
  campaignId?: string;
  exp: number;
}

const DEFAULT_EXPIRY_SECONDS = 180 * 24 * 60 * 60;

function signPayload(encodedPayload: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(encodedPayload, 'utf8')
    .digest('base64url');
}

export function createUnsubscribeToken(
  input: Omit<UnsubscribeTokenPayload, 'exp'> & { expiresInSeconds?: number },
  secret: string
): string {
  const payload: UnsubscribeTokenPayload = {
    email: input.email.trim().toLowerCase(),
    merchantId: input.merchantId,
    ...(input.campaignId ? { campaignId: input.campaignId } : {}),
    exp:
      Math.floor(Date.now() / 1000) +
      (input.expiresInSeconds ?? DEFAULT_EXPIRY_SECONDS),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url'
  );
  const signature = signPayload(encodedPayload, secret);
  return `${encodedPayload}.${signature}`;
}

export function verifyUnsubscribeToken(
  token: string,
  secret: string
): UnsubscribeTokenPayload | null {
  if (!token || !secret) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }

  const [encodedPayload, providedSignature] = parts;
  if (!encodedPayload || !providedSignature) {
    return null;
  }

  const expectedSignature = signPayload(encodedPayload, secret);
  const providedBuf = Buffer.from(providedSignature, 'utf8');
  const expectedBuf = Buffer.from(expectedSignature, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as Partial<UnsubscribeTokenPayload>;

    if (
      typeof parsed.email !== 'string' ||
      !parsed.email ||
      typeof parsed.merchantId !== 'string' ||
      !parsed.merchantId ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }

    if (parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }

    return {
      email: parsed.email.trim().toLowerCase(),
      merchantId: parsed.merchantId,
      ...(typeof parsed.campaignId === 'string'
        ? { campaignId: parsed.campaignId }
        : {}),
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

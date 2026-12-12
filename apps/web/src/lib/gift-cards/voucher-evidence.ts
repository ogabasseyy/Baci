import 'server-only';

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { parsePetrockPlayStationVoucher } from '../imei-providers/petrock/playstation-voucher';

const voucherReceipt = z.object({
  voucher_code: z.string().regex(/^[A-Z0-9][A-Z0-9-]{5,63}$/i),
});

export function sealGiftCardReplay(
  replay: string,
  orderId: string,
  key: string
) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv);
  cipher.setAAD(Buffer.from(orderId, 'utf8'));
  const ciphertext = Buffer.concat([
    cipher.update(replay, 'utf8'),
    cipher.final(),
  ]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${ciphertext.toString('base64url')}`;
}

export function readGiftCardVoucher(
  sealed: string,
  orderId: string,
  key: string | undefined
): string | undefined {
  if (!key || !/^[a-f0-9]{64}$/i.test(key) || sealed.length > 88_000) return;
  const [version, iv, tag, ciphertext, extra] = sealed.split('.');
  if (version !== 'v1' || !iv || !tag || !ciphertext || extra !== undefined)
    return;
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(key, 'hex'),
      Buffer.from(iv, 'base64url'),
      { authTagLength: 16 }
    );
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    decipher.setAAD(Buffer.from(orderId, 'utf8'));
    const replay = Buffer.concat([
      decipher.update(Buffer.from(ciphertext, 'base64url')),
      decipher.final(),
    ]).toString('utf8');

    const playStationVoucher = parsePetrockPlayStationVoucher(replay);
    if (playStationVoucher) return playStationVoucher;

    // Only an explicitly identified voucher in the supported receipt shape is
    // deliverable. Unknown Petrock formats stay private for operator review.
    const receipt = voucherReceipt.safeParse(JSON.parse(replay));
    return receipt.data?.voucher_code;
  } catch {
    return;
  }
}

'use client';

import { useEffect, useState } from 'react';
import { giftHandle, previewGift } from '@/lib/share-earn';
import type { DiscountCodeInputProps } from './discount-code-input';

export function useShareGiftCode({
  shareEarn,
  appliedDiscount,
  merchantId,
  productIds,
  cartTotal,
  onRemove,
}: Omit<DiscountCodeInputProps, 'onApply'>) {
  const [code, setCode] = useState('');
  useEffect(() => {
    if (!shareEarn || appliedDiscount) return;
    const invite = document.cookie
      .split('; ')
      .find((part) => part.startsWith('oga_gift='))
      ?.slice(9);
    if (invite && giftHandle(`@${invite}`)) {
      setCode((current) => current || `@${invite}`);
      // biome-ignore lint/suspicious/noDocumentCookie: one-time invite on browsers without Cookie Store support
      document.cookie = 'oga_gift=; Max-Age=0; Path=/; SameSite=Lax; Secure';
    }
  }, [shareEarn, appliedDiscount]);

  const giftCart = JSON.stringify([merchantId, productIds, cartTotal]);
  useEffect(() => {
    if (
      appliedDiscount?.giftCart &&
      (!shareEarn || appliedDiscount.giftCart !== giftCart)
    )
      onRemove();
  }, [giftCart, appliedDiscount, shareEarn, onRemove]);

  const handle = shareEarn && giftHandle(code.trim());
  const validateGift = handle
    ? async () => {
        const result = await previewGift(
          merchantId,
          handle,
          productIds ?? [],
          async (args) => {
            const { createClient } = await import('@/lib/supabase/client');
            return createClient().rpc('share_gift', args);
          }
        ).catch(() => null);
        return result ? { ...result, giftCart } : null;
      }
    : undefined;
  return { code, setCode, validateGift };
}

'use server';

import {
  confirmAuthenticatedGiftCardQuote,
  issueAuthenticatedGiftCardQuote,
} from '@/lib/gift-cards/authenticated-wallet';
import { readPilotPetrockOffer } from '@/lib/gift-cards/pilot-petrock-offer';
import {
  confirmGiftCardPilot,
  issueGiftCardPilotQuote,
} from '@/lib/gift-cards/pilot-wallet';
import { getGiftCardPilotConfig } from '@/lib/gift-cards/pilot-wallet-config';
import { getGiftCardPilotReviewConfig } from '@/lib/gift-cards/pilot-wallet-review-config';
import { getGiftCardQuote } from '@/lib/gift-cards/quote';
import {
  confirmRetailWalletQuote,
  isRetailWalletEnabled,
  issueRetailWalletQuote,
} from '@/lib/gift-cards/retail-wallet';
import { createClient } from '@/lib/supabase/server';
import { giftCardWalletReviewSchema } from '@/schemas/gift-card-wallet-review';

type PilotWalletState =
  | { status: 'idle' }
  | { status: 'error'; message: string }
  | { status: 'review'; totalKobo: number }
  | {
      status: 'quote';
      totalKobo: number;
      expiresAt: number;
      token: string;
      message?: string;
    }
  | { status: 'confirmed' | 'refunded'; orderId: string };

const customerMessages = new Set([
  'Sign in to use your wallet.',
  'Gift card pilot is unavailable.',
  'Petrock price or availability could not be verified.',
  'Gift card pricing is temporarily unavailable',
  'Gift card payment could not be confirmed',
  'Price changed. No wallet debit was made.',
  'Please request a fresh price before confirming.',
  'The displayed price expired. Get a fresh quote.',
  'Fresh price expired. Get a fresh quote.',
  'The price expired. Get a fresh quote.',
  'Your wallet balance is too low for this gift card.',
]);

export async function runPilotWalletAction(
  previous: PilotWalletState,
  form: FormData
): Promise<PilotWalletState> {
  const unavailable = 'The gift card pilot is currently unavailable.';
  const intent = form.get('intent');
  if (form.get('checkoutScope') === 'retail') {
    const productId = form.get('productId');
    if (typeof productId !== 'string' || !isRetailWalletEnabled(productId)) {
      return {
        status: 'error',
        message: 'Gift card checkout is temporarily unavailable.',
      };
    }
    try {
      const supabase = await createClient();
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user?.email_confirmed_at || data.user.is_anonymous) {
        return {
          status: 'error',
          message: 'Sign in with a verified email to use your wallet.',
        };
      }
      if (intent === 'quote') {
        return {
          status: 'quote',
          ...(await issueRetailWalletQuote(productId)),
        };
      }
      if (intent === 'confirm' && form.get('region') === 'US') {
        const order = await confirmRetailWalletQuote({
          token: form.get('token'),
          productId,
          userId: data.user.id,
        });
        return {
          status: order.order_status === 'refunded' ? 'refunded' : 'confirmed',
          orderId: order.order_id,
        };
      }
      return {
        status: 'error',
        message: 'Confirm that your account region is United States.',
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (
        customerMessages.has(message) &&
        message !== 'Gift card payment could not be confirmed'
      ) {
        return { status: 'error', message };
      }
      if (intent === 'confirm' && previous.status === 'quote') {
        return {
          ...previous,
          message:
            'We could not confirm the payment yet. Try confirming this same quote again to check its status.',
        };
      }
      return {
        status: 'error',
        message: 'Gift card checkout is temporarily unavailable.',
      };
    }
  }
  if (intent === 'review') {
    const input = giftCardWalletReviewSchema.safeParse({
      productId: form.get('productId'),
    });
    const review = getGiftCardPilotReviewConfig();
    if (!input.success || !review || input.data.productId !== review.productId)
      return { status: 'error', message: unavailable };

    try {
      const supabase = await createClient();
      const { data, error } = await supabase.auth.getUser();
      if (error || data.user?.id !== review.userId)
        return { status: 'error', message: unavailable };
      if (!(await readPilotPetrockOffer(review.productId))) {
        return {
          status: 'error',
          message: 'Petrock price or availability could not be verified.',
        };
      }
      return {
        status: 'review',
        totalKobo: await getGiftCardQuote(
          review.usdCents,
          review.markup,
          review.rateKey
        ),
      };
    } catch {
      return {
        status: 'error',
        message: 'Gift card pricing is temporarily unavailable',
      };
    }
  }
  const config = getGiftCardPilotConfig();
  if (!config || form.get('productId') !== config.productId)
    return { status: 'error', message: unavailable };

  const dependencies = {
    async getUserId() {
      const supabase = await createClient();
      const { data, error } = await supabase.auth.getUser();
      return error ? undefined : data.user?.id;
    },
    readPetrockOffer: () => readPilotPetrockOffer(config.productId),
    issue: issueAuthenticatedGiftCardQuote,
    confirm: confirmAuthenticatedGiftCardQuote,
  };
  try {
    if (intent === 'quote') {
      return {
        status: 'quote',
        ...(await issueGiftCardPilotQuote(config, dependencies)),
      };
    }
    if (intent === 'confirm') {
      if (form.get('region') !== 'US') {
        return {
          status: 'error',
          message:
            'Confirm that your PlayStation account region is United States.',
        };
      }
      const order = await confirmGiftCardPilot(
        {
          expiresAt: Number(form.get('expiresAt')),
          token: form.get('token'),
        },
        config,
        dependencies
      );
      if (order?.order_status === 'refunded') {
        return {
          status: 'refunded',
          orderId: order.order_id,
        };
      }
      if (order) return { status: 'confirmed', orderId: order.order_id };
    }
  } catch (error) {
    if (error instanceof Error && customerMessages.has(error.message)) {
      return { status: 'error', message: error.message };
    }
    console.warn('[gift-card-pilot] Unexpected wallet action failure', {
      operation: intent === 'confirm' ? 'confirm' : 'quote',
    });
  }
  return {
    status: 'error',
    message:
      'Could not confirm the pilot. Check your balance or request a new price.',
  };
}

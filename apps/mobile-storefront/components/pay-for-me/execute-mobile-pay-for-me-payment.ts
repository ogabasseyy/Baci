import { buildPayForMeUrl } from '@baci/shared/lib';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { resolveMobileStorefrontOrigin } from '@/components/orders/OrderSuccessPayForMeCard';
import { supabase } from '@/lib/supabase';
import { hydrateCustomer } from '@/stores/auth-customer-hydration';
import { useAuthStore } from '@/stores/auth-store';
import {
  claimMobilePayForMeOxygenOrder,
  initializeMobilePayForMePayment,
  type MobilePayForMeMethod,
  type MobilePayForMeRequest,
  type MobilePayForMeVirtualAccount,
  verifyMobilePayForMePayment,
} from './pay-for-me-api';

export interface ActiveMobileCrypto {
  address: string;
  chain: string;
  currency: string;
  crypto_amount: string;
}

export type MobilePayForMeSubmitOutcome =
  | { kind: 'navigated' }
  | { kind: 'dva'; dva: MobilePayForMeVirtualAccount }
  | { kind: 'crypto'; crypto: ActiveMobileCrypto }
  | { kind: 'verifying'; reference: string }
  | { kind: 'refreshed' }
  | { kind: 'error'; message: string };

export async function executeMobilePayForMeSubmit(params: {
  data: MobilePayForMeRequest;
  selectedMethod: MobilePayForMeMethod;
  payerName: string;
  payerEmail: string;
  payerPhone: string;
  onRefresh: () => void;
}): Promise<MobilePayForMeSubmitOutcome> {
  const { data, selectedMethod, payerName, payerEmail, payerPhone, onRefresh } =
    params;

  if (selectedMethod === 'oxygen') {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.access_token) {
      const returnPath = `/pay-for-me/${encodeURIComponent(data.token)}?merchant_slug=${encodeURIComponent(data.merchant.slug)}`;
      router.push({
        pathname: '/auth/login',
        params: { returnTo: encodeURIComponent(returnPath) },
      });
      return {
        kind: 'error',
        message:
          'Sign in to your account to continue with Oxygen installments.',
      };
    }
    const claimed = await claimMobilePayForMeOxygenOrder({
      token: data.token,
      merchantSlug: data.merchant.slug,
      accessToken: session.access_token,
    });
    const authState = useAuthStore.getState();
    const targetMerchantId = claimed.merchantId || authState.merchantId || '';
    const hasLinkedCustomer =
      Boolean(authState.customer?.id) &&
      (!targetMerchantId ||
        authState.customer?.merchant_id === targetMerchantId);
    if (!hasLinkedCustomer && session.user && targetMerchantId) {
      const hydrated = await hydrateCustomer({
        merchantId: targetMerchantId,
        user: session.user,
        useTimeout: false,
      });
      if (hydrated) {
        useAuthStore.setState({
          user: session.user,
          session,
          customer: hydrated,
          merchantId: targetMerchantId,
        });
      }
    }
    router.push({
      pathname: '/oxygen-checkout',
      params: { orderId: claimed.orderId },
    });
    return { kind: 'navigated' };
  }

  if (selectedMethod === 'credit_direct') {
    const baseUrl = buildPayForMeUrl({
      token: data.token,
      origin: resolveMobileStorefrontOrigin(),
    }).replace('/pay-for-me/', '/pay-for-me-web/');
    await WebBrowser.openBrowserAsync(`${baseUrl}?method=credit_direct`);
    onRefresh();
    return { kind: 'refreshed' };
  }

  if (!payerName.trim() || !payerEmail.trim() || !payerPhone.trim()) {
    return {
      kind: 'error',
      message:
        'Enter your name, email address, and phone number for your payment receipt.',
    };
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();

  const res = await initializeMobilePayForMePayment({
    token: data.token,
    merchantSlug: data.merchant.slug,
    payerName: payerName.trim(),
    payerEmail: payerEmail.trim(),
    payerPhone: payerPhone.trim(),
    method: selectedMethod,
    accessToken: session?.access_token ?? null,
  });

  if (res.dva) {
    return { kind: 'dva', dva: res.dva };
  }
  if (res.crypto_payment?.address) {
    return { kind: 'crypto', crypto: res.crypto_payment };
  }

  const redirectUrl = res.authorization_url || res.checkout_url;
  if (!redirectUrl) {
    throw new Error('Payment provider did not return a checkout link.');
  }

  await WebBrowser.openBrowserAsync(redirectUrl);
  if (res.reference) {
    try {
      const verification = await verifyMobilePayForMePayment(
        data.token,
        res.reference
      );
      if (verification.status === 'failed') {
        onRefresh();
        return {
          kind: 'error',
          message: 'That payment did not go through. You can try again below.',
        };
      }
      if (!verification.success) {
        return { kind: 'verifying', reference: res.reference };
      }
    } catch {
      return { kind: 'verifying', reference: res.reference };
    }
  }
  onRefresh();
  return { kind: 'refreshed' };
}

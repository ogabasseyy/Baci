import type { Dispatch, SetStateAction } from 'react';
import { isOxygenPaymentSurface } from '@/lib/proxy/oxygen-payment-surface';
import { isOxygenSelfieUrl } from './OxygenHostedSelfie';
import type { OxygenSelfieRenewHandler } from './use-oxygen-selfie-renewal-bridge';

/**
 * Checks whether the current browser document permits Oxygen hosted/selfie
 * iframes (CSP `frame-src` + `Permissions-Policy: camera=...`), returning
 * inline surface handlers when permitted or document handoff fallbacks otherwise.
 */
export function resolveOxygenDialogSurfaces(input: {
  embedded: boolean;
  orderId: string;
  hostedOrigins: readonly string[];
  selfieOrigins: readonly string[];
  paymentUrl: string | null;
  setPaymentUrl: Dispatch<SetStateAction<string | null>>;
  onOpenSelfie: (url: string, workflowId?: string) => void;
  onRegisterSelfieRenewal: (handler: OxygenSelfieRenewHandler) => () => void;
}): {
  openPayment: Dispatch<SetStateAction<string | null>>;
  openSelfie: ((url: string, workflowId?: string) => void) | null;
  registerSelfieRenewal:
    | ((handler: OxygenSelfieRenewHandler) => () => void)
    | null;
} {
  const onOxygenDocument =
    !input.embedded ||
    (typeof window !== 'undefined' &&
      isOxygenPaymentSurface(
        window.location.pathname,
        new URLSearchParams(window.location.search)
      ));
  const allowInlineSelfie =
    !input.embedded || (onOxygenDocument && input.selfieOrigins.length > 0);
  const allowInlinePayment =
    !input.embedded || (onOxygenDocument && input.hostedOrigins.length > 0);

  return {
    openSelfie: allowInlineSelfie
      ? (url, workflowId) => {
          if (isOxygenSelfieUrl(url, input.selfieOrigins)) {
            input.onOpenSelfie(url, workflowId);
          }
        }
      : null,
    registerSelfieRenewal: allowInlineSelfie
      ? input.onRegisterSelfieRenewal
      : null,
    openPayment: allowInlinePayment
      ? input.setPaymentUrl
      : (next) => {
          const url =
            typeof next === 'function' ? next(input.paymentUrl) : next;
          if (url && typeof window !== 'undefined') {
            window.location.assign(
              `/payments/oxygen/${encodeURIComponent(input.orderId)}`
            );
          }
        },
  };
}

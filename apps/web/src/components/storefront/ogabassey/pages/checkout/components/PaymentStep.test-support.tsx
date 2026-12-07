import type { ComponentProps } from 'react';
import { vi } from 'vitest';
import type { PaymentMethod, PaymentTab } from '../types';
import { PaymentOptionsPanel } from './PaymentOptionsPanel';

export type StepName = 'contact' | 'delivery' | 'payment';

export interface CompletedSteps {
  contact: boolean;
  delivery: boolean;
}

export interface FeatureSettings {
  paystack_enabled?: boolean;
  korapay_enabled?: boolean;
  juicyway_enabled?: boolean;
  pay_on_delivery_enabled?: boolean;
  credpal_enabled?: boolean;
  credit_direct_enabled?: boolean;
  klump_enabled?: boolean;
  klump_min_amount?: number | string | null;
  klump_max_amount?: number | string | null;
  wallet_paystack_dva_enabled?: boolean;
}

/** Synchronous stand-in for `DeferredPaymentOptionsPanel` used by `PaymentStep` tests. */
export function DeferredPaymentOptionsPanel(
  props: ComponentProps<typeof PaymentOptionsPanel>
) {
  return <PaymentOptionsPanel {...props} />;
}

/** Builds fresh default `PaymentStep` props for each suite instance. */
export function createPaymentStepDefaultProps() {
  return {
    currentStep: 'payment' as StepName,
    completedSteps: { contact: true, delivery: true } as CompletedSteps,
    paymentTab: 'full' as PaymentTab,
    setPaymentTab: vi.fn(),
    paymentMethod: '' as PaymentMethod,
    setPaymentMethod: vi.fn(),
    isProcessing: false,
    isPayForMeValid: true,
    isDeliveryValid: true,
    payForMeDetails: { name: '', contact: '', note: '' },
    setPayForMeDetails: vi.fn(),
    dva: { isInitializingDva: false },
    newsletterOptIn: false,
    setNewsletterOptIn: vi.fn(),
    handlePlaceOrder: vi.fn(),
    setCurrentStep: vi.fn(),
    merchant: { paystack_subaccount_code: 'ACCT_123' },
    user: null,
    remainingAmount: 10000,
    orderAmount: 10000,
    redvaultAvailable: false,
    redvaultStatus: 'idle' as const,
    redvaultSummary: null,
    redvaultOrderReady: false,
  };
}

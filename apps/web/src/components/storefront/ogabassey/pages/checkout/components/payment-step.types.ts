import type { ProformaInvoiceDueDays } from '@baci/shared';
import type { PaymentMethod, PaymentTab } from '../types';
import type { FeatureSettings } from './payment-step-availability';
import type {
  RedvaultPaymentStatus,
  RedvaultQuoteSummary,
} from './redvault/RedvaultPaymentOption';

export type StepName = 'contact' | 'delivery' | 'payment';

export interface CompletedSteps {
  contact: boolean;
  delivery: boolean;
}

export interface PaymentStepProps {
  currentStep: StepName;
  focusOnActivate?: boolean;
  completedSteps: CompletedSteps;
  paymentTab: PaymentTab;
  setPaymentTab: (v: PaymentTab) => void;
  paymentMethod: PaymentMethod;
  setPaymentMethod: (v: PaymentMethod) => void;
  isProcessing: boolean;
  isPayForMeValid: boolean;
  isDeliveryValid: boolean;
  payForMeDetails: { name: string; contact: string; note: string };
  setPayForMeDetails: (v: {
    name: string;
    contact: string;
    note: string;
  }) => void;
  billingCompanyName?: string;
  setBillingCompanyName?: (v: string) => void;
  invoiceDueDays?: ProformaInvoiceDueDays;
  setInvoiceDueDays?: (v: ProformaInvoiceDueDays) => void;
  dva: { isInitializingDva: boolean };
  newsletterOptIn: boolean;
  setNewsletterOptIn: (v: boolean) => void;
  handlePlaceOrder: () => void;
  setCurrentStep: (step: StepName) => void;
  merchant:
    | {
        paystack_subaccount_code?: string | null;
        paystack_subaccount_configured?: boolean | null;
        feature_settings?: FeatureSettings | null;
      }
    | null
    | undefined;
  user: { id: string } | null | undefined;
  oxygenAllowed?: boolean;
  remainingAmount: number;
  orderAmount: number;
  currency?: string;
  redvaultAvailable: boolean;
  redvaultStatus: RedvaultPaymentStatus;
  redvaultSummary: RedvaultQuoteSummary | null;
  redvaultOrderReady: boolean;
  podEligible?: boolean;
  podLoading?: boolean;
  podReasonMessage?: string | null;
}

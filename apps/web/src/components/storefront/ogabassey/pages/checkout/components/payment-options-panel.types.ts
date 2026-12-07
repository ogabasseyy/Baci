import type { ProformaInvoiceDueDays } from '@baci/shared';
import type { PaymentMethod, PaymentTab } from '../types';
import type { FeatureSettings } from './payment-step-availability';
import type { RedvaultPaymentStatus, RedvaultQuoteSummary } from './redvault/RedvaultPaymentOption';

export interface PaymentOptionsPanelProps {
  paymentTab: PaymentTab;
  setPaymentTab: (v: PaymentTab) => void;
  paymentMethod: PaymentMethod;
  setPaymentMethod: (v: PaymentMethod) => void;
  paystackCheckoutAvailable: boolean;
  korapayCheckoutAvailable: boolean;
  bankTransferCheckoutAvailable: boolean;
  featureSettings?: FeatureSettings | null;
  klumpEligible: boolean;
  creditDirectEligible?: boolean;
  oxygenEligible?: boolean;
  payForMeAvailable?: boolean;
  hasInstallmentOptions: boolean;
  currency?: string | null;
  redvaultAvailable: boolean;
  redvaultStatus: RedvaultPaymentStatus;
  redvaultSummary: RedvaultQuoteSummary | null;
  podEligible?: boolean;
  podLoading?: boolean;
  podReasonMessage?: string | null;
  billingCompanyName?: string;
  setBillingCompanyName?: (v: string) => void;
  invoiceDueDays?: ProformaInvoiceDueDays;
  setInvoiceDueDays?: (v: ProformaInvoiceDueDays) => void;
  payForMeDetails?: { name: string; contact: string; note: string };
  setPayForMeDetails?: (v: {
    name: string;
    contact: string;
    note: string;
  }) => void;
}

import type { useAuthSafe } from '@/contexts/auth-context';
import type { CartItem, useCart } from '@/hooks/cart';
import type { SharedCartSyncStatus } from '@/hooks/cart/cart-types';
import type { MerchantData } from '@/hooks/merchant/types';
import type { PendingCheckoutOrderSnapshot } from '../pending-checkout-order';
import type { BankCardOfferSelection } from '../preview-bank-card-offer';
import type { ResumedOrder } from '../types';
import type {
  OpenOxygenCheckoutOrder,
  OpenOxygenConflictChoice,
} from './open-oxygen-order-guard';
import type { useCheckoutDeliverySession } from './use-checkout-delivery-session';
import type { DvaModalData } from './use-checkout-dva-session';
import type { useCheckoutFormState } from './use-checkout-form-state';
import type { useCheckoutPaymentSession } from './use-checkout-payment-session';
import type { useCheckoutStepState } from './use-checkout-step-state';
import type { useCheckoutSubmissionState } from './use-checkout-submission-state';
import type {
  JuicywayPendingOrder,
  useJuicywayPayment,
} from './use-juicyway-payment';
import type { useStorefrontCustomerSession } from './use-storefront-customer-session';
import type { useWalletFundedBankTransfer } from './use-wallet-funded-bank-transfer';

type Form = ReturnType<typeof useCheckoutFormState>['values'];
type DeliverySession = ReturnType<typeof useCheckoutDeliverySession>;
type PaymentSession = ReturnType<typeof useCheckoutPaymentSession>;
type StepActions = Pick<
  ReturnType<typeof useCheckoutStepState>,
  'setCurrentStep' | 'setCompletedSteps'
>;
type AuthUser = NonNullable<ReturnType<typeof useAuthSafe>>['user'];

export interface CheckoutOrderSubmissionContext {
  account: {
    createAccount: boolean;
    password: string;
    user: AuthUser | null | undefined;
    waitForResolvedCustomerAuth: ReturnType<
      typeof useStorefrontCustomerSession
    >['waitForResolvedAuthenticated'];
    openAuthModal?: () => void;
  };
  cart: {
    cart: CartItem[];
    checkoutCart: CartItem[];
    checkoutCartTotal: number;
    clearCart: () => void;
    removeFromCart: ReturnType<typeof useCart>['removeFromCart'];
    /** Authoritative cart identity for bound checkout; absent for legacy carts. */
    sharedCartEnabled?: boolean;
    sharedCartRef?: { cartId: string; version: number } | null;
    /** Subset of shared-cart server line IDs when checking out a single POD/prepaid group. */
    selectedSharedCartLineIds?: string[];
    /** True when a partial shared-cart checkout is missing one or more server line IDs (fail closed). */
    hasUnresolvedSharedCartSubset?: boolean;
    /** True when a scoped checkout (?group=pod|prepaid) has not resolved eligibility yet (fail closed). */
    scopedGroupBlocked?: boolean;
    /** Records this order's cleanup mode (full vs subset line IDs) keyed by orderId/reference. */
    recordOrderCleanup?: (keys: readonly (string | null | undefined)[]) => void;
    /** Executes order-scoped cleanup for a previously fenced paid order ID. */
    clearCartForOrder?: (orderId: string) => void;
    /** Refetches the authoritative snapshot; absent for legacy carts. */
    refreshSharedCart?: () => Promise<void>;
    /** Sync state of the shared cart; bound submit requires 'synced'. */
    sharedCartSyncStatus?: SharedCartSyncStatus | null;
  };
  contact: Pick<
    Form,
    | 'customerEmail'
    | 'customerPhone'
    | 'firstName'
    | 'lastName'
    | 'newsletterOptIn'
  >;
  delivery: {
    session: DeliverySession;
    method: Form['deliveryMethod'];
    airportType: Form['airportType'];
    airportRequiresQuote: Form['airportRequiresQuote'];
    newAddressStreet: Form['newAddressStreet'];
    newAddressCity: Form['newAddressCity'];
    newAddressState: Form['newAddressState'];
    merchantCountry: string;
    giftWrappingCost: number;
    effectiveItemSubtotal: number;
    taxAmount: number;
  };
  merchant: MerchantData | null | undefined;
  navigation: StepActions & {
    pushSuccessRoute: (path: string) => void;
    getHref: (path: string) => string;
  };
  order: {
    pending: PendingCheckoutOrderSnapshot | null;
    clearPending: () => void;
    setPending: (value: PendingCheckoutOrderSnapshot | null) => void;
    setOrderCreated: (value: boolean) => void;
    clearCheckoutSession: () => void;
    setDvaData: (value: DvaModalData | null) => void;
    setIsInitializingDva: (value: boolean) => void;
    setPendingCryptoOrder: (value: JuicywayPendingOrder | null) => void;
    setShowCryptoSelector: (value: boolean) => void;
    setCryptoPaymentData: ReturnType<
      typeof useJuicywayPayment
    >['setCryptoPaymentData'];
    walletFundedTransfer: ReturnType<typeof useWalletFundedBankTransfer>;
  };
  payment: {
    bankCardOffer?: BankCardOfferSelection;
    recoverSavedOffer?: boolean;
    session: PaymentSession;
    bankTransferAvailable: boolean;
    paystackAvailable: boolean;
    korapayAvailable: boolean;
    redvaultAvailable: boolean;
    currencyCode: string;
    openOxygenConflictResolver?: (
      openOrder: OpenOxygenCheckoutOrder
    ) => Promise<OpenOxygenConflictChoice>;
  };
  resumed: {
    order: ResumedOrder | null;
    preferredGateway: 'credpal' | 'credit_direct' | null;
    trackingToken: string | null;
    merchantSlugFromResume: string | null;
  };
  processing: {
    setIsProcessing: (value: boolean) => void;
    isOrderInFlightRef: { current: boolean };
    tryBeginSubmission: (blocked: boolean) => boolean;
    releaseSubmission: () => void;
    handleSubmissionError: ReturnType<
      typeof useCheckoutSubmissionState
    >['handleSubmissionError'];
  };
}

import { Star } from 'lucide-react';
import { BACI_GOOGLE_REVIEW_URL } from '@/lib/post-purchase-actions';
import { OrderSuccessNavigationLink } from './order-success-navigation-link';

interface OrderSuccessRecoveryActionProps {
  getHref: (path: string) => string;
  hasExpiredLinkState: boolean;
  hasRecoveryState: boolean;
  isAuthenticated: boolean;
}

export function OrderSuccessRecoveryAction({
  getHref,
  hasExpiredLinkState,
  hasRecoveryState,
  isAuthenticated,
}: OrderSuccessRecoveryActionProps) {
  if (hasExpiredLinkState) {
    return (
      <OrderSuccessNavigationLink
        href={getHref(isAuthenticated ? '/account/orders' : '/track-order')}
        primary
      >
        {isAuthenticated ? 'View My Orders' : 'Track My Order'}
      </OrderSuccessNavigationLink>
    );
  }
  if (hasRecoveryState) {
    return (
      <OrderSuccessNavigationLink href={getHref('/checkout')} primary>
        Return to Checkout
      </OrderSuccessNavigationLink>
    );
  }
  return null;
}

export function OrderSuccessContinueShoppingLink({
  getHref,
  hasRecoveryState,
}: {
  getHref: (path: string) => string;
  hasRecoveryState: boolean;
}) {
  return (
    <OrderSuccessNavigationLink href={getHref('/')} primary={!hasRecoveryState}>
      Continue Shopping
    </OrderSuccessNavigationLink>
  );
}

export function OrderSuccessGoogleReviewLink({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <a
      href={BACI_GOOGLE_REVIEW_URL}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center justify-center gap-2 px-6 py-4 bg-store-background text-store-background-text font-bold rounded-xl border border-store-border hover:bg-store-secondary hover:text-store-secondary-text transition-colors w-full"
    >
      <Star size={18} />
      Leave a Google Review
    </a>
  );
}

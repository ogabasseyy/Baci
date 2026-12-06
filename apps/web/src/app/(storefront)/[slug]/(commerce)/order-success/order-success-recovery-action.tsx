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

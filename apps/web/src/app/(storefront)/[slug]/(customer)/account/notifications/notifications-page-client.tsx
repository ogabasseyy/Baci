'use client';

import Link from 'next/link';
import { OgabasseyV2Notifications } from '@/components/storefront/ogabassey/pages/notifications';
import { useCustomerAuth } from '@/contexts/customer-auth-context';
import { useMerchant } from '@/hooks/use-merchant-client';
import { asRoute, joinRouteBasePath } from '@/lib/routes';
import './notifications.css';

export function NotificationsPageClient() {
  const { merchant, loading, basePath = '' } = useMerchant();
  const { customer, isAuthenticated, isLoading } = useCustomerAuth();

  if (!loading && !isLoading && isAuthenticated && customer && merchant?.id) {
    return (
      <OgabasseyV2Notifications
        key={`${merchant.id}:${customer.id}`}
        merchantId={merchant.id}
        accountHref={asRoute(joinRouteBasePath(basePath, '/account'))}
      />
    );
  }

  const signIn = joinRouteBasePath(basePath, '/account/login');
  const returnTo = joinRouteBasePath(basePath, '/account/notifications');

  return (
    <div className="oga-inbox">
      <header className="oga-inbox-heading">
        <h1>Notifications</h1>
      </header>
      <div className="oga-inbox-message">
        {loading || isLoading ? (
          <p role="status">Checking your account…</p>
        ) : (
          <>
            <p>Sign in to see updates about your device savings.</p>
            <Link
              className="oga-inbox-action"
              href={asRoute(
                `${signIn}?redirect=${encodeURIComponent(returnTo)}`
              )}
            >
              Sign in
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

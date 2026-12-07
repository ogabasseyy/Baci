'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import styles from '@/components/storefront/ogabassey/pages/checkout/components/payment-handoff.module.css';
import { useCustomerAuth } from '@/contexts/customer-auth-context';
import { asRoute } from '@/lib/routes';
import { isDomainIdentifier } from '@/lib/validation';

/** Resume only after the customer provider finishes account-switch reconciliation. */
export function CheckoutReturn({
  slug,
  next,
}: {
  slug: string;
  next?: string;
}) {
  const { isLoading, isAuthenticated } = useCustomerAuth();
  const router = useRouter();
  const [invalidDestination, setInvalidDestination] = useState(false);
  const basePath =
    slug && !isDomainIdentifier(slug) ? `/${encodeURIComponent(slug)}` : '';
  useEffect(() => {
    if (isLoading || !isAuthenticated) return;
    try {
      const destination = new URL(next || '/checkout', window.location.origin);
      if (
        destination.origin === window.location.origin &&
        (destination.pathname === '/checkout' ||
          (basePath !== '' && destination.pathname === `${basePath}/checkout`))
      ) {
        setInvalidDestination(false);
        router.replace(asRoute(`${destination.pathname}${destination.search}`));
      } else {
        setInvalidDestination(true);
      }
    } catch {
      setInvalidDestination(true);
    }
  }, [isLoading, isAuthenticated, next, basePath, router]);
  return (
    <div className={styles.screen}>
      <section className={styles.panel} aria-labelledby="checkout-return-title">
        <h1 className={styles.title} id="checkout-return-title">
          Continue to checkout
        </h1>
        <p className={styles.description} role="status">
          {isLoading
            ? 'Preparing your checkout…'
            : invalidDestination
              ? 'We couldn’t open that checkout.'
              : isAuthenticated
                ? 'Returning to checkout…'
                : 'We could not restore your checkout.'}
        </p>
        {!isLoading && invalidDestination ? (
          <a className={styles.primary} href={asRoute(`${basePath}/checkout`)}>
            Return to checkout
          </a>
        ) : !isLoading && !isAuthenticated ? (
          <a
            className={styles.primary}
            href={asRoute(`${basePath}/account/login`)}
          >
            Sign in again
          </a>
        ) : null}
      </section>
    </div>
  );
}

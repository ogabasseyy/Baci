import { ShieldCheck } from 'lucide-react';
import { CheckoutPageHeading } from '@/components/storefront/ogabassey/pages/checkout/components/CheckoutPageHeading';
import { checkoutScreenStyles } from '@/components/storefront/ogabassey/pages/checkout/components/checkout-screen-styles';
import { Skeleton } from '@/components/ui/skeleton';

/** Keep the checkout geometry visible while route data streams in. */
export default function CheckoutLoading() {
  return (
    <div
      role="status"
      aria-label="Loading checkout"
      aria-busy="true"
      className="ogabassey-checkout-page min-h-screen bg-store-secondary pb-20"
    >
      <style>{checkoutScreenStyles}</style>
      <div aria-hidden="true">
        <div className="ogabassey-checkout-page__header flex h-16 items-center justify-center border-b border-store-border bg-store-background">
          <div className="flex items-center gap-2 font-bold text-store-background-text">
            <ShieldCheck className="size-4 text-green-600" />
            Secure Checkout
          </div>
        </div>
        <div className="ogabassey-checkout-page__content w-full px-4 py-8 sm:px-6 lg:px-8">
          <CheckoutPageHeading />
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div className="space-y-6 lg:col-span-8">
              <section className="ogabassey-checkout-page__step rounded-2xl border border-store-border bg-store-background p-6 shadow-sm">
                <h2 className="mb-6 text-lg font-bold text-store-background-text">
                  Contact Information
                </h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  {['name', 'email', 'phone', 'address'].map((field) => (
                    <div key={field} className="space-y-2">
                      <Skeleton className="bg-store-secondary h-3 w-20" />
                      <Skeleton className="bg-store-secondary h-12 w-full" />
                    </div>
                  ))}
                </div>
              </section>
              {['Delivery Method', 'Payment Method'].map((title) => (
                <section
                  key={title}
                  className="ogabassey-checkout-page__step rounded-2xl border border-store-border bg-store-background px-6 py-4 shadow-sm"
                >
                  <h2 className="text-lg font-bold text-store-background-text/60">
                    {title}
                  </h2>
                </section>
              ))}
            </div>
            <aside className="ogabassey-checkout-page__summary lg:col-span-4 hidden h-fit space-y-6 rounded-2xl border border-store-border bg-store-background p-6 shadow-sm lg:block">
              <h2 className="text-lg font-bold text-store-background-text">
                Order Summary
              </h2>
              <Skeleton className="bg-store-secondary h-20 w-full" />
              <Skeleton className="bg-store-secondary h-4 w-full" />
              <Skeleton className="bg-store-secondary h-4 w-3/4" />
            </aside>
          </div>
        </div>
      </div>
    </div>
  );
}

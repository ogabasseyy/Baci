import '@/app/(storefront)/storefront-checkout.css';
import '@/app/(storefront)/storefront-ogabassey-dark-mode-checkout-utilities.css';
import { type ReactNode, Suspense } from 'react';
import { CheckoutRecordingGate } from './checkout-recording-gate';

export default function CheckoutLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  return (
    <>
      {children}
      <Suspense fallback={null}>
        <CheckoutRecordingGate params={params} />
      </Suspense>
    </>
  );
}

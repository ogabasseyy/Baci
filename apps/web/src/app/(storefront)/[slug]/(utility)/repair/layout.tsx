import '@/app/(storefront)/storefront-utility.css';
import type { ReactNode } from 'react';
import { REPAIR_BOOKING_LCP_CSS } from '@/app/(storefront)/repair-booking-lcp-css';

export default function RepairBookingLcpLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <>
      <style href="storefront-repair-booking-lcp" precedence="high">
        {REPAIR_BOOKING_LCP_CSS}
      </style>
      {children}
    </>
  );
}

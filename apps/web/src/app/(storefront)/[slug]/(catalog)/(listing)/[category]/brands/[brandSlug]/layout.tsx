import type { ReactNode } from 'react';
import { AUTHORITY_HUB_LCP_CSS } from '@/app/(storefront)/authority-hub-lcp-css';

export default function BrandAuthorityHubLcpLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <>
      <style href="storefront-authority-hub-lcp" precedence="high">
        {AUTHORITY_HUB_LCP_CSS}
      </style>
      {children}
    </>
  );
}
